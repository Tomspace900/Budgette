import { reconcile } from '../src/domain/reconcile'
import type { Transaction } from '../src/domain/types'
import type { Doc, Id } from './_generated/dataModel'
import type { MutationCtx } from './_generated/server'

export function toDomain(doc: Doc<'transactions'>): Transaction {
  const { _id, _creationTime, userId: _owner, txId, ...rest } = doc
  return { id: txId, ...rest }
}

/**
 * Ajoute ou met à jour les opérations reçues, puis requalifie les flux de toutes les opérations
 * avec mes noms enregistrés. Seules les opérations qui changent sont réécrites. Renvoie le nombre
 * d'opérations nouvelles.
 */
export async function saveReconciled(
  ctx: MutationCtx,
  userId: Id<'users'>,
  incoming: Transaction[] = [],
): Promise<number> {
  const existing = await ctx.db
    .query('transactions')
    .withIndex('by_user_txId', (q) => q.eq('userId', userId))
    .collect()
  const settings = await ctx.db
    .query('settings')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique()
  const docIds = new Map(existing.map((d) => [d.txId, d._id]))
  const byId = new Map(existing.map((d) => [d.txId, toDomain(d)]))
  let added = 0
  for (const t of incoming) {
    if (!byId.has(t.id)) added++
    byId.set(t.id, t)
  }

  const before = new Map(existing.map((d) => [d.txId, JSON.stringify(toDomain(d))]))
  for (const t of reconcile([...byId.values()], settings?.ownerNames ?? [])) {
    const { id, ...fields } = t
    const docId = docIds.get(id)
    if (!docId) await ctx.db.insert('transactions', { userId, txId: id, ...fields })
    else if (before.get(id) !== JSON.stringify(t)) {
      await ctx.db.replace(docId, { userId, txId: id, ...fields })
    }
  }
  return added
}
