import { duplicatePairs, withoutOtherSource } from '../src/domain/enableBanking'
import { reconcile } from '../src/domain/reconcile'
import type { Transaction } from '../src/domain/types'
import type { Doc, Id } from './_generated/dataModel'
import type { MutationCtx, QueryCtx } from './_generated/server'

export function toDomain(doc: Doc<'transactions'>): Transaction {
  const { _id, _creationTime, userId: _owner, txId, ...rest } = doc
  return { id: txId, ...rest }
}

/**
 * Opérations du propriétaire, flux requalifiés à la lecture avec ses noms et ses comptes : une
 * règle de rapprochement modifiée, un nom ajouté ou un type de compte changé vaut aussitôt pour
 * tout l'historique, sans réimport.
 */
export async function reconciledTransactions(ctx: QueryCtx, userId: Id<'users'>): Promise<Transaction[]> {
  const [docs, settings] = await Promise.all([
    ctx.db
      .query('transactions')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect(),
    ctx.db
      .query('settings')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .unique(),
  ])
  return reconcile(docs.map(toDomain), settings?.ownerNames ?? [], settings?.accounts ?? [])
}

/**
 * Ajoute ou met à jour les opérations reçues, telles que lues dans le relevé (le dernier export
 * fait foi). Seules celles qui changent sont réécrites. Renvoie le nombre d'opérations nouvelles.
 * `otherSource` : écarte d'abord les opérations de la banque qu'un relevé a déjà apportées sous un
 * autre identifiant (voir `withoutOtherSource`).
 */
export async function upsertTransactions(
  ctx: MutationCtx,
  userId: Id<'users'>,
  received: Transaction[],
  { otherSource = false }: { otherSource?: boolean } = {},
): Promise<number> {
  const existing = await ctx.db
    .query('transactions')
    .withIndex('by_user_txId', (q) => q.eq('userId', userId))
    .collect()
  const known = new Map(existing.map((d) => [d.txId, d]))
  const incoming = otherSource ? withoutOtherSource(received, existing.map((d) => ({ ...d, id: d.txId }))) : received
  let added = 0
  for (const t of incoming) {
    const { id, ...fields } = t
    const doc = known.get(id)
    if (!doc) {
      added++
      await ctx.db.insert('transactions', { userId, txId: id, ...fields })
      known.set(id, { ...fields, userId, txId: id } as Doc<'transactions'>)
    } else if (JSON.stringify(toDomain(doc)) !== JSON.stringify(t)) {
      await ctx.db.replace(doc._id, { userId, txId: id, ...fields })
    }
  }
  return added
}

/**
 * Sur ces comptes, retire les opérations de la banque qu'un relevé double (le relevé l'emporte,
 * voir `duplicatePairs`) ; leurs annotations passent à l'opération du relevé qui n'en a pas.
 * Renvoie le nombre d'opérations retirées.
 */
export async function resolveDuplicates(ctx: MutationCtx, userId: Id<'users'>, accounts: readonly string[]): Promise<number> {
  const wanted = new Set(accounts)
  const docs = (
    await ctx.db
      .query('transactions')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect()
  ).filter((d) => wanted.has(d.account))
  const byId = new Map(docs.map((d) => [d.txId, d]))
  const pairs = duplicatePairs(docs.map((d) => ({ id: d.txId, account: d.account, bookedOn: d.bookedOn, amount: d.amount })))
  for (const { synced, statement } of pairs) {
    const notes = await ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', synced))
      .collect()
    const kept = await ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', statement))
      .first()
    for (const n of notes) {
      if (kept) await ctx.db.delete(n._id)
      else await ctx.db.patch(n._id, { txId: statement })
    }
    await ctx.db.delete(byId.get(synced)!._id)
  }
  return pairs.length
}
