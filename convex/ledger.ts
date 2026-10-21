import { ConvexError, v } from 'convex/values'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { internalMutation, type MutationCtx, mutation, query } from './_generated/server'
import { reconciledTransactions, upsertTransactions } from './flows'
import { requireOwner } from './lib'
import { bank, transactionFields } from './schema'
import { scheduleNaming } from './naming'
import { settingsDoc } from './settings'

const { txId: _txId, ...transactionInput } = transactionFields
/** Opération telle que le navigateur la produit : `id` côté domaine, `txId` en base. */
const transaction = v.object({ id: v.string(), ...transactionInput })

const account = transactionFields.account
const importMeta = {
  fileName: v.string(),
  bank,
  accounts: v.array(account),
  from: v.string(),
  to: v.string(),
  balanceCheck: v.optional(v.object({ checkedDays: v.number(), mismatches: v.array(v.string()) })),
}
const balance = v.object({ account, amount: v.number(), asOf: v.string() })

/**
 * Toutes les opérations du propriétaire, flux entre comptes requalifiés à la lecture. Les autres
 * calculs se font ensuite dans le navigateur.
 */
export const transactions = query({
  args: {},
  returns: v.array(transaction),
  handler: async (ctx) => reconciledTransactions(ctx, await requireOwner(ctx)),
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
 * (le dernier export fait foi) ; les flux entre comptes se requalifient à la lecture.
 */
export const importFile = mutation({
  args: { ...importMeta, transactions: v.array(transaction), closingBalances: v.array(balance) },
  returns: v.object({ added: v.number(), duplicates: v.number() }),
  handler: async (ctx, { transactions: incoming, closingBalances, ...file }) => {
    const userId = await requireOwner(ctx)
    const added = await upsertTransactions(ctx, userId, incoming)
    await setBalances(ctx, userId, closingBalances)
    await ctx.db.insert('imports', {
      userId,
      ...file,
      importedAt: new Date().toISOString(),
      added,
      duplicates: incoming.length - added,
    })
    // Les opérations que les règles classent d'emblée sont nommées en arrière-plan.
    if (added > 0) await scheduleNaming(ctx)
    return { added, duplicates: incoming.length - added }
  },
})

/** Remplace les relevés et les annotations par le contenu d'une sauvegarde. */
export const restore = mutation({
  args: {
    transactions: v.array(transaction),
    closingBalances: v.array(balance),
    exceptionalIds: v.array(v.string()),
    // En paires, pas en objets : un identifiant d'opération porte le libellé brut, et Convex
    // n'accepte que de l'ASCII dans les noms de champ.
    assignments: v.array(v.object({ txId: v.string(), categoryId: v.string() })),
    plannedLinks: v.array(v.object({ txId: v.string(), plannedId: v.string() })),
    smoothing: v.optional(v.array(v.object({ txId: v.string(), months: v.number() }))),
    naming: v.optional(
      v.array(v.object({ txId: v.string(), label: v.optional(v.string()), description: v.optional(v.string()) })),
    ),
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

    await upsertTransactions(ctx, userId, args.transactions)
    await setBalances(ctx, userId, args.closingBalances)
    const exceptional = new Set(args.exceptionalIds)
    const assignments = new Map(args.assignments.map((a) => [a.txId, a.categoryId]))
    const plannedLinks = new Map(args.plannedLinks.map((p) => [p.txId, p.plannedId]))
    const smoothing = new Map((args.smoothing ?? []).map((s) => [s.txId, s.months]))
    const naming = new Map((args.naming ?? []).map((n) => [n.txId, n]))
    const txIds = new Set([...exceptional, ...assignments.keys(), ...plannedLinks.keys(), ...smoothing.keys(), ...naming.keys()])
    for (const txId of txIds) {
      await ctx.db.insert('annotations', {
        userId,
        txId,
        assignment: assignments.get(txId),
        planned: plannedLinks.get(txId),
        exceptional: exceptional.has(txId) || undefined,
        smoothMonths: smoothing.get(txId),
        label: naming.get(txId)?.label,
        description: naming.get(txId)?.description,
      })
    }
    return null
  },
})

export async function setBalances(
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

/** Temps laissé pour annuler la suppression d'un compte avant que ses opérations ne soient effacées. */
export const PURGE_DELAY_MS = 30_000

/**
 * Supprime un compte avec tout ce qui vient de lui. Le navigateur le retire des réglages, avec
 * « Annuler » ; ses données sont effacées après `PURGE_DELAY_MS`, sauf s'il a été rétabli.
 */
export const removeAccount = mutation({
  args: { account },
  returns: v.null(),
  handler: async (ctx, { account: id }) => {
    const userId = await requireOwner(ctx)
    const found = (await settingsDoc(ctx, userId))?.accounts?.find((a) => a.id === id)
    if (!found) throw new ConvexError('Compte introuvable.')
    await ctx.scheduler.runAfter(PURGE_DELAY_MS, internal.banks.purgeAccount, { userId, account: id, bank: found.bank })
    return null
  },
})

/**
 * Efface un compte supprimé : ses opérations et leurs annotations, son solde, sa part des relevés
 * importés. Rien si le compte a été rétabli entre-temps. Quand plus aucun compte de sa banque n'est
 * connecté, l'accès à la banque est oublié ; ses sessions sont renvoyées pour être rendues.
 */
export const purgeAccount = internalMutation({
  args: { userId: v.id('users'), account, bank },
  returns: v.array(v.string()),
  handler: async (ctx, { userId, account: id, bank: accountBank }) => {
    const accounts = (await settingsDoc(ctx, userId))?.accounts ?? []
    if (accounts.some((a) => a.id === id)) return []
    const transactions = (
      await ctx.db
        .query('transactions')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId))
        .collect()
    ).filter((t) => t.account === id)
    for (const t of transactions) {
      const annotation = await ctx.db
        .query('annotations')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', t.txId))
        .unique()
      if (annotation) await ctx.db.delete(annotation._id)
      await ctx.db.delete(t._id)
    }
    const balances = await ctx.db
      .query('balances')
      .withIndex('by_user_account', (q) => q.eq('userId', userId).eq('account', id))
      .collect()
    for (const b of balances) await ctx.db.delete(b._id)
    const imports = await ctx.db
      .query('imports')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    for (const record of imports) {
      if (!record.accounts.includes(id)) continue
      const rest = record.accounts.filter((a) => a !== id)
      if (rest.length === 0) await ctx.db.delete(record._id)
      else await ctx.db.patch(record._id, { accounts: rest })
    }
    if (accounts.some((a) => a.syncFrom && a.bank === accountBank)) return []
    const links = (
      await ctx.db
        .query('bankLinks')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect()
    ).filter((l) => l.bank === accountBank)
    for (const link of links) await ctx.db.delete(link._id)
    return links.map((l) => l.sessionId)
  },
})
