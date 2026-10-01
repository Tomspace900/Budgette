import { v } from 'convex/values'
import { reconcile } from '../src/domain/reconcile'
import type { Transaction } from '../src/domain/types'
import type { Doc, Id } from './_generated/dataModel'
import { type MutationCtx, mutation, query } from './_generated/server'
import { requireOwner } from './lib'
import { transactionFields } from './schema'

const { txId: _txId, ...transactionInput } = transactionFields
/** Opération telle que le navigateur la produit : `id` côté domaine, `txId` en base. */
const transaction = v.object({ id: v.string(), ...transactionInput })

const account = transactionFields.account
const importMeta = {
  fileName: v.string(),
  bank: v.union(v.literal('boursobank'), v.literal('traderepublic')),
  accounts: v.array(account),
  from: v.string(),
  to: v.string(),
  balanceCheck: v.optional(v.object({ checkedDays: v.number(), mismatches: v.array(v.string()) })),
}
const balance = v.object({ account, amount: v.number(), asOf: v.string() })

function toDomain(doc: Doc<'transactions'>): Transaction {
  const { _id, _creationTime, userId: _owner, txId, ...rest } = doc
  return { id: txId, ...rest }
}

/** Toutes les opérations du propriétaire. Les calculs se font ensuite dans le navigateur. */
export const transactions = query({
  args: {},
  returns: v.array(transaction),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const docs = await ctx.db
      .query('transactions')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect()
    return docs.map(toDomain)
  },
})

/** Historique des imports et derniers soldes connus. */
export const meta = query({
  args: {},
  returns: v.object({
    imports: v.array(
      v.object({ id: v.string(), importedAt: v.string(), added: v.number(), duplicates: v.number(), ...importMeta }),
    ),
    balances: v.array(balance),
  }),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const imports = await ctx.db
      .query('imports')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .collect()
    const balances = await ctx.db
      .query('balances')
      .withIndex('by_user_account', (q) => q.eq('userId', userId))
      .collect()
    return {
      imports: imports.map(({ _id, _creationTime, userId: _owner, ...rest }) => ({ id: _id, ...rest })),
      balances: balances.map(({ account, amount, asOf }) => ({ account, amount, asOf })),
    }
  },
})

/**
 * Enregistre un relevé déjà lu par le navigateur. Une opération connue est mise à jour
 * (le dernier export fait foi), puis les flux internes sont requalifiés sur l'ensemble.
 */
export const importFile = mutation({
  args: { ...importMeta, transactions: v.array(transaction), closingBalances: v.array(balance) },
  returns: v.object({ added: v.number(), duplicates: v.number() }),
  handler: async (ctx, { transactions: incoming, closingBalances, ...file }) => {
    const userId = await requireOwner(ctx)
    const added = await upsert(ctx, userId, incoming)
    await setBalances(ctx, userId, closingBalances)
    await ctx.db.insert('imports', {
      userId,
      ...file,
      importedAt: new Date().toISOString(),
      added,
      duplicates: incoming.length - added,
    })
    return { added, duplicates: incoming.length - added }
  },
})

/** Remplace les relevés et les annotations par le contenu d'une sauvegarde. */
export const restore = mutation({
  args: {
    transactions: v.array(transaction),
    closingBalances: v.array(balance),
    exceptionalIds: v.array(v.string()),
    assignments: v.record(v.string(), v.string()),
    plannedLinks: v.record(v.string(), v.string()),
    smoothing: v.optional(v.record(v.string(), v.number())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireOwner(ctx)
    await wipe(ctx, userId)
    const annotations = await ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect()
    for (const a of annotations) await ctx.db.delete(a._id)

    await upsert(ctx, userId, args.transactions)
    await setBalances(ctx, userId, args.closingBalances)
    const exceptional = new Set(args.exceptionalIds)
    const smoothing = args.smoothing ?? {}
    const txIds = new Set([
      ...exceptional,
      ...Object.keys(args.assignments),
      ...Object.keys(args.plannedLinks),
      ...Object.keys(smoothing),
    ])
    for (const txId of txIds) {
      await ctx.db.insert('annotations', {
        userId,
        txId,
        assignment: args.assignments[txId],
        planned: args.plannedLinks[txId],
        exceptional: exceptional.has(txId) || undefined,
        smoothMonths: smoothing[txId],
      })
    }
    return null
  },
})

/** Insère ou met à jour les opérations, requalifie les flux, et renvoie le nombre de nouvelles. */
async function upsert(ctx: MutationCtx, userId: Id<'users'>, incoming: Transaction[]): Promise<number> {
  const existing = await ctx.db
    .query('transactions')
    .withIndex('by_user_txId', (q) => q.eq('userId', userId))
    .collect()
  const docIds = new Map(existing.map((d) => [d.txId, d._id]))
  const byId = new Map(existing.map((d) => [d.txId, toDomain(d)]))
  let added = 0
  for (const t of incoming) {
    if (!byId.has(t.id)) added++
    byId.set(t.id, t)
  }

  const before = new Map(existing.map((d) => [d.txId, JSON.stringify(toDomain(d))]))
  for (const t of reconcile([...byId.values()])) {
    const { id, ...fields } = t
    const docId = docIds.get(id)
    if (!docId) await ctx.db.insert('transactions', { userId, txId: id, ...fields })
    else if (before.get(id) !== JSON.stringify(t)) {
      await ctx.db.replace(docId, { userId, txId: id, ...fields })
    }
  }
  return added
}

async function setBalances(
  ctx: MutationCtx,
  userId: Id<'users'>,
  balances: { account: Doc<'balances'>['account']; amount: number; asOf: string }[],
): Promise<void> {
  for (const b of balances) {
    const known = await ctx.db
      .query('balances')
      .withIndex('by_user_account', (q) => q.eq('userId', userId).eq('account', b.account))
      .unique()
    if (!known) await ctx.db.insert('balances', { userId, ...b })
    // Un export plus ancien ne doit pas écraser un solde plus récent.
    else if (known.asOf <= b.asOf) await ctx.db.patch(known._id, { amount: b.amount, asOf: b.asOf })
  }
}

async function wipe(ctx: MutationCtx, userId: Id<'users'>): Promise<void> {
  const transactions = await ctx.db
    .query('transactions')
    .withIndex('by_user_txId', (q) => q.eq('userId', userId))
    .collect()
  const imports = await ctx.db
    .query('imports')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect()
  const balances = await ctx.db
    .query('balances')
    .withIndex('by_user_account', (q) => q.eq('userId', userId))
    .collect()
  for (const doc of [...transactions, ...imports, ...balances]) await ctx.db.delete(doc._id)
}
