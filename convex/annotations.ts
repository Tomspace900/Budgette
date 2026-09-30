import { v } from 'convex/values'
import type { Doc, Id } from './_generated/dataModel'
import { type MutationCtx, mutation, query } from './_generated/server'
import { requireOwner } from './lib'

type Patch = Partial<Pick<Doc<'annotations'>, 'assignment' | 'exceptional' | 'aiReviewed' | 'aiAccepted'>>

/** Annotations posées sur les opérations : classement manuel, exceptionnel, suivi Gemini. */
export const list = query({
  args: {},
  returns: v.array(
    v.object({
      txId: v.string(),
      assignment: v.optional(v.string()),
      exceptional: v.optional(v.boolean()),
      aiReviewed: v.optional(v.boolean()),
      aiAccepted: v.optional(v.boolean()),
    }),
  ),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const docs = await ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect()
    return docs.map(({ txId, assignment, exceptional, aiReviewed, aiAccepted }) => ({
      txId,
      assignment,
      exceptional,
      aiReviewed,
      aiAccepted,
    }))
  },
})

/** Classe une opération à la main ; `null` rend la main aux règles. */
export const assign = mutation({
  args: { txId: v.string(), targetId: v.union(v.string(), v.null()), fromAi: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { txId, targetId, fromAi }) => {
    const userId = await requireOwner(ctx)
    await patch(ctx, userId, txId, {
      assignment: targetId ?? undefined,
      aiAccepted: targetId !== null && fromAi ? true : undefined,
    })
    return null
  },
})

export const setExceptional = mutation({
  args: { txId: v.string(), exceptional: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { txId, exceptional }) => {
    const userId = await requireOwner(ctx)
    await patch(ctx, userId, txId, { exceptional: exceptional || undefined })
    return null
  },
})

/** Marque des opérations comme analysées par Gemini, ou oublie ces analyses. */
export const setReviewed = mutation({
  args: { txIds: v.array(v.string()), reviewed: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { txIds, reviewed }) => {
    const userId = await requireOwner(ctx)
    for (const txId of txIds) await patch(ctx, userId, txId, { aiReviewed: reviewed || undefined })
    return null
  },
})

/**
 * Retire des classements manuels : ceux qui visent `targetId` (poste ou catégorie supprimés),
 * ou tous si `targetId` est absent. `forgetReviews` oublie aussi les analyses Gemini.
 */
export const clearAssignments = mutation({
  args: { targetId: v.optional(v.string()), forgetReviews: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { targetId, forgetReviews }) => {
    const userId = await requireOwner(ctx)
    const docs = await ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect()
    for (const doc of docs) {
      const matches = doc.assignment !== undefined && (targetId === undefined || doc.assignment === targetId)
      if (!matches && !(forgetReviews && doc.aiReviewed)) continue
      await write(ctx, doc, {
        ...(matches ? { assignment: undefined, aiAccepted: undefined } : {}),
        ...(forgetReviews ? { aiReviewed: undefined } : {}),
      })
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
  const empty = !next.assignment && !next.exceptional && !next.aiReviewed && !next.aiAccepted
  if (empty) await ctx.db.delete(doc._id)
  else await ctx.db.patch(doc._id, change)
}
