import { v } from 'convex/values'
import { YEARLY_SMOOTHING } from '../src/domain/budget'
import { budgetMonthOf } from '../src/domain/budgetMonth'
import { DESCRIPTION_MAX, LABEL_MAX } from '../src/domain/labels'
import { DEFAULT_SETTINGS, isReferenceIncome, type Settings, withAccountRules } from '../src/domain/settings'
import type { Doc, Id } from './_generated/dataModel'
import { internalMutation, type MutationCtx, mutation, query } from './_generated/server'
import { buildSearchText, toDomain } from './flows'
import { requireOwner } from './lib'
import { loadStoredSettings } from './settings'
import { affectedMonthsFrom, recomputeMonthSummaries } from './summaries'

type Patch = Partial<
  Pick<
    Doc<'annotations'>,
    'assignment' | 'planned' | 'exceptional' | 'smoothMonths' | 'aiAccepted' | 'label' | 'description' | 'named'
  >
>

/**
 * Annotations posées sur les opérations : catégorie et dépense prévue choisies à la main,
 * exceptionnelle, classement venu de Gemini, libellé choisi et description.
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
      label: v.optional(v.string()),
      description: v.optional(v.string()),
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
      label: a.label,
      description: a.description,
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
    await refreshAfterClassification(ctx, userId, txId)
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
    await refreshAfterClassification(ctx, userId, txId)
    return null
  },
})

/**
 * Libellé choisi et description d'une opération : absent, inchangé ; `null` ou vide, effacé (le
 * libellé du relevé revient).
 */
const naming = {
  txId: v.string(),
  label: v.optional(v.union(v.string(), v.null())),
  description: v.optional(v.union(v.string(), v.null())),
  /** Gemini a regardé l'opération : elle ne lui sera plus soumise. */
  named: v.optional(v.boolean()),
}

export const name = mutation({
  args: naming,
  returns: v.null(),
  handler: async (ctx, change) => {
    const userId = await requireOwner(ctx)
    await rename(ctx, userId, change)
    return null
  },
})

/** Plusieurs opérations à la fois : les propositions de Gemini pour un mois, ou leur annulation. */
export const nameMany = mutation({
  args: { items: v.array(v.object(naming)) },
  returns: v.null(),
  handler: async (ctx, { items }) => {
    const userId = await requireOwner(ctx)
    for (const change of items) await rename(ctx, userId, change)
    return null
  },
})

export async function rename(
  ctx: MutationCtx,
  userId: Id<'users'>,
  { txId, label, description, named }: { txId: string; label?: string | null; description?: string | null; named?: boolean },
): Promise<void> {
  const clean = (text: string | null, max: number) => text?.replace(/\s+/g, ' ').trim().slice(0, max) || undefined
  await patch(ctx, userId, txId, {
    ...(label !== undefined ? { label: clean(label, LABEL_MAX) } : {}),
    ...(description !== undefined ? { description: clean(description, DESCRIPTION_MAX) } : {}),
    ...(named !== undefined ? { named: named || undefined } : {}),
  })
  if (label !== undefined || description !== undefined) {
    const [tx, ann] = await Promise.all([
      ctx.db.query('transactions').withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId)).unique(),
      ctx.db.query('annotations').withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId)).unique(),
    ])
    if (tx) {
      const searchText = buildSearchText(tx, ann)
      if (tx.searchText !== searchText) await ctx.db.patch(tx._id, { searchText })
    }
  }
}

/**
 * Propositions du nommage de fond : chaque opération regardée est marquée, et reçoit le libellé
 * et la description proposés, sauf ceux posés entre-temps à la main.
 */
export const applyNaming = internalMutation({
  args: {
    userId: v.id('users'),
    looked: v.array(v.string()),
    items: v.array(v.object({ txId: v.string(), label: v.optional(v.string()), description: v.optional(v.string()) })),
  },
  returns: v.null(),
  handler: async (ctx, { userId, looked, items }) => {
    const proposals = new Map(items.map((i) => [i.txId, i]))
    for (const txId of looked) {
      const doc = await ctx.db
        .query('annotations')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId))
        .unique()
      const proposal = proposals.get(txId)
      await rename(ctx, userId, {
        txId,
        named: true,
        ...(proposal?.label && !doc?.label ? { label: proposal.label } : {}),
        ...(proposal?.description && !doc?.description ? { description: proposal.description } : {}),
      })
    }
    return null
  },
})

/** Exceptionnelle : sort du budget et de la marge ; exclusive du lissage. */
export const setExceptional = mutation({
  args: { txId: v.string(), exceptional: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { txId, exceptional }) => {
    const userId = await requireOwner(ctx)
    const before = await ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId))
      .unique()
    await patch(ctx, userId, txId, { exceptional: exceptional || undefined, ...(exceptional ? { smoothMonths: undefined } : {}) })
    const tx = await ctx.db
      .query('transactions')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId))
      .unique()
    if (tx && !tx.superseded) {
      const span = Math.max(before?.smoothMonths ?? 1, YEARLY_SMOOTHING)
      await recomputeMonthSummaries(ctx, userId, await affectedMonthsFrom(ctx, userId, tx.budgetMonth, span))
    }
    return null
  },
})

/** Lisse une dépense sur un nombre de mois (2 à 60), ou `null` pour l'arrêter ; exclusif d'exceptionnelle. */
export const setSmoothing = mutation({
  args: { txId: v.string(), months: v.union(v.number(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { txId, months }) => {
    const userId = await requireOwner(ctx)
    const before = await ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId))
      .unique()
    const valid = months !== null && Number.isInteger(months) && months >= 2 && months <= 60
    await patch(ctx, userId, txId, valid ? { smoothMonths: months, exceptional: undefined } : { smoothMonths: undefined })
    const tx = await ctx.db
      .query('transactions')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId))
      .unique()
    if (tx && !tx.superseded) {
      const span = Math.max(before?.smoothMonths ?? 1, valid ? months : 1, YEARLY_SMOOTHING)
      await recomputeMonthSummaries(ctx, userId, await affectedMonthsFrom(ctx, userId, tx.budgetMonth, span))
    }
    return null
  },
})

/** Retire les choix manuels qui visent une catégorie ou une dépense prévue supprimées. */
export async function clearAnnotationChoices(
  ctx: MutationCtx,
  userId: Id<'users'>,
  field: 'category' | 'planned',
  id: string,
): Promise<void> {
  const touched: string[] = []
  if (field === 'category') {
    const docs = await ctx.db
      .query('annotations')
      .withIndex('by_user_assignment', (q) => q.eq('userId', userId).eq('assignment', id))
      .collect()
    for (const doc of docs) {
      touched.push(doc.txId)
      await write(ctx, doc, { assignment: undefined, aiAccepted: undefined })
    }
  } else {
    const docs = await ctx.db
      .query('annotations')
      .withIndex('by_user_planned', (q) => q.eq('userId', userId).eq('planned', id))
      .collect()
    for (const doc of docs) {
      touched.push(doc.txId)
      await write(ctx, doc, { planned: undefined })
    }
  }
  for (const txId of touched) await refreshAfterClassification(ctx, userId, txId)
}

/** Retire les choix manuels qui visent une catégorie ou une dépense prévue supprimées. */
export const clearChoices = mutation({
  args: { field: v.union(v.literal('category'), v.literal('planned')), id: v.string() },
  returns: v.null(),
  handler: async (ctx, { field, id }) => {
    await clearAnnotationChoices(ctx, await requireOwner(ctx), field, id)
    return null
  },
})

/**
 * Après un changement de catégorie ou de ligne prévue sur `txId` : recalcule `budgetMonth`
 * (si jour >= 25 et revenu de référence) et met à jour les résumés mensuels touchés.
 */
export async function refreshAfterClassification(ctx: MutationCtx, userId: Id<'users'>, txId: string): Promise<void> {
  const [tx, ann, saved] = await Promise.all([
    ctx.db.query('transactions').withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId)).unique(),
    ctx.db.query('annotations').withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId)).unique(),
    loadStoredSettings(ctx, userId),
  ])
  if (!tx || tx.superseded) return

  const stored = saved ?? DEFAULT_SETTINGS
  const txSettings: Settings = {
    ...stored,
    ...withAccountRules(stored),
    assignments: ann?.assignment ? { [txId]: ann.assignment } : {},
    plannedLinks: ann?.planned !== undefined ? { [txId]: ann.planned } : {},
    smoothing: ann?.smoothMonths !== undefined ? { [txId]: ann.smoothMonths } : {},
  }
  const nextMonth = budgetMonthOf(tx.date, isReferenceIncome(toDomain(tx), txSettings))
  const oldMonth = tx.budgetMonth
  if (nextMonth !== oldMonth) {
    await ctx.db.patch(tx._id, { budgetMonth: nextMonth })
  }

  const hasYearly = stored.planned.some((p) => p.period === 'yearly')
  const span = Math.max(ann?.smoothMonths ?? 1, hasYearly ? YEARLY_SMOOTHING : 1)
  const months = new Set<string>(await affectedMonthsFrom(ctx, userId, oldMonth, span))
  if (nextMonth !== oldMonth) {
    for (const m of await affectedMonthsFrom(ctx, userId, nextMonth, span)) months.add(m)
  }
  await recomputeMonthSummaries(ctx, userId, months)
}

export async function patchAnnotation(ctx: MutationCtx, userId: Id<'users'>, txId: string, change: Patch): Promise<void> {
  const doc = await ctx.db
    .query('annotations')
    .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId))
    .unique()
  if (doc) await write(ctx, doc, change)
  else if (Object.values(change).some((value) => value !== undefined)) {
    await ctx.db.insert('annotations', { userId, txId, ...change })
  }
}

const patch = patchAnnotation

/** Applique le changement ; une annotation devenue vide est supprimée. */
async function write(ctx: MutationCtx, doc: Doc<'annotations'>, change: Patch): Promise<void> {
  const next = { ...doc, ...change }
  // Une dépense prévue vide est un choix (« aucune ») : elle garde l'annotation.
  const empty =
    !next.assignment &&
    next.planned === undefined &&
    !next.exceptional &&
    next.smoothMonths === undefined &&
    !next.aiAccepted &&
    !next.label &&
    !next.description &&
    !next.named
  if (empty) await ctx.db.delete(doc._id)
  else await ctx.db.patch(doc._id, change)
}
