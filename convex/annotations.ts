import { v } from 'convex/values'
import type { Doc, Id } from './_generated/dataModel'
import { type MutationCtx, mutation, query } from './_generated/server'
import { requireOwner } from './lib'

type Patch = Partial<Pick<Doc<'annotations'>, 'assignment' | 'planned' | 'exceptional' | 'smoothMonths' | 'aiAccepted'>>

/**
 * Annotations posées sur les opérations : catégorie et dépense prévue choisies à la main,
 * exceptionnelle, classement venu de Gemini.
 */
export const list = query({
  args: {},
  returns: v.array(
    v.object({
      txId: v.string(),
      assignment: v.optional(v.string()),
      planned: v.optional(v.string()),
      exceptional: v.optional(v.boolean()),
      smoothMonths: v.optional(v.number()),
      aiAccepted: v.optional(v.boolean()),
    }),
  ),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const docs = await ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect()
    return docs.map((a) => ({
      txId: a.txId,
      assignment: a.assignment,
      planned: a.planned,
      exceptional: a.exceptional,
      smoothMonths: a.smoothMonths,
      aiAccepted: a.aiAccepted,
    }))
  },
})

/** Classe une opération à la main ; `null` rend la main aux règles. */
export const assign = mutation({
  args: { txId: v.string(), categoryId: v.union(v.string(), v.null()), fromAi: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { txId, categoryId, fromAi }) => {
    const userId = await requireOwner(ctx)
    await patch(ctx, userId, txId, {
      assignment: categoryId ?? undefined,
      aiAccepted: categoryId !== null && fromAi ? true : undefined,
    })
    return null
  },
})

/** Rattache une opération à une dépense prévue (chaîne vide : à aucune) ; `null` rend la main aux règles. */
export const linkPlanned = mutation({
  args: { txId: v.string(), plannedId: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { txId, plannedId }) => {
    const userId = await requireOwner(ctx)
    await patch(ctx, userId, txId, { planned: plannedId ?? undefined })
    return null
  },
})

/** Exceptionnelle : sort du budget et de la marge ; exclusive du lissage. */
export const setExceptional = mutation({
  args: { txId: v.string(), exceptional: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { txId, exceptional }) => {
    const userId = await requireOwner(ctx)
    await patch(ctx, userId, txId, { exceptional: exceptional || undefined, ...(exceptional ? { smoothMonths: undefined } : {}) })
    return null
  },
})

/** Lisse une dépense sur un nombre de mois (2 à 60), ou `null` pour l'arrêter ; exclusif d'exceptionnelle. */
export const setSmoothing = mutation({
  args: { txId: v.string(), months: v.union(v.number(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { txId, months }) => {
    const userId = await requireOwner(ctx)
    const valid = months !== null && Number.isInteger(months) && months >= 2 && months <= 60
    await patch(ctx, userId, txId, valid ? { smoothMonths: months, exceptional: undefined } : { smoothMonths: undefined })
    return null
  },
})

/** Retire les choix manuels qui visent une catégorie ou une dépense prévue supprimées. */
export const clearChoices = mutation({
  args: { field: v.union(v.literal('category'), v.literal('planned')), id: v.string() },
  returns: v.null(),
  handler: async (ctx, { field, id }) => {
    const userId = await requireOwner(ctx)
    const docs = await ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect()
    for (const doc of docs) {
      if (field === 'category' && doc.assignment === id) {
        await write(ctx, doc, { assignment: undefined, aiAccepted: undefined })
      } else if (field === 'planned' && doc.planned === id) {
        await write(ctx, doc, { planned: undefined })
      }
    }
    return null
  },
})

async function patch(ctx: MutationCtx, userId: Id<'users'>, txId: string, change: Patch): Promise<void> {
  const doc = await ctx.db
    .query('annotations')
    .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId))
    .unique()
  if (doc) await write(ctx, doc, change)
  else if (Object.values(change).some((value) => value !== undefined)) {
    await ctx.db.insert('annotations', { userId, txId, ...change })
  }
}

/** Applique le changement ; une annotation devenue vide est supprimée. */
async function write(ctx: MutationCtx, doc: Doc<'annotations'>, change: Patch): Promise<void> {
  const next = { ...doc, ...change }
  // Une dépense prévue vide est un choix (« aucune ») : elle garde l'annotation.
  const empty =
    !next.assignment && next.planned === undefined && !next.exceptional && next.smoothMonths === undefined && !next.aiAccepted
  if (empty) await ctx.db.delete(doc._id)
  else await ctx.db.patch(doc._id, change)
}
