import { v } from 'convex/values'
import { classificationCandidates } from '../src/domain/ai/classify'
import { computeBase } from '../src/domain/budget'
import { shiftMonth } from '../src/domain/budgetMonth'
import { DEFAULT_SETTINGS, type Settings, withAccountRules } from '../src/domain/settings'
import type { Transaction } from '../src/domain/types'
import type { Doc, Id } from './_generated/dataModel'
import type { MutationCtx, QueryCtx } from './_generated/server'
import { loadStoredSettings } from './settings'

export const monthSummaryFields = {
  month: v.string(),
  txCount: v.number(),
  unclassifiedCount: v.number(),
  cushionLeft: v.number(),
  spent: v.number(),
  budget: v.number(),
  expectedIncome: v.number(),
  otherIncomeTotal: v.number(),
  realSavingsNet: v.number(),
  exceptionalTotal: v.number(),
  categorySpent: v.record(v.string(), v.number()),
  saveback: v.number(),
}

export const monthSummaryValidator = v.object(monthSummaryFields)

function docToDomain(doc: Doc<'transactions'>): Transaction {
  const { _id, _creationTime, userId: _owner, txId, superseded: _sup, searchText: _st, ...rest } = doc
  return { id: txId, ...rest }
}

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  return (ty - fy) * 12 + (tm - fm)
}

async function fetchAnnotations(
  ctx: QueryCtx,
  userId: Id<'users'>,
  txIds: Iterable<string>,
): Promise<Doc<'annotations'>[]> {
  const unique = [...new Set(txIds)]
  const docs = await Promise.all(
    unique.map((txId) =>
      ctx.db
        .query('annotations')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId))
        .unique(),
    ),
  )
  return docs.filter((d): d is Doc<'annotations'> => d !== null)
}

function buildSettings(
  stored: typeof DEFAULT_SETTINGS | NonNullable<Awaited<ReturnType<typeof loadStoredSettings>>>,
  annotations: Doc<'annotations'>[],
): { settings: Settings; exceptionalIds: Set<string> } {
  const settings: Settings = {
    ...stored,
    ...withAccountRules(stored),
    assignments: Object.fromEntries(annotations.flatMap((a) => (a.assignment ? [[a.txId, a.assignment]] : []))),
    plannedLinks: Object.fromEntries(annotations.flatMap((a) => (a.planned !== undefined ? [[a.txId, a.planned]] : []))),
    smoothing: Object.fromEntries(annotations.flatMap((a) => (a.smoothMonths !== undefined ? [[a.txId, a.smoothMonths]] : []))),
  }
  const exceptionalIds = new Set(annotations.filter((a) => a.exceptional).map((a) => a.txId))
  return { settings, exceptionalIds }
}

/**
 * Recalcule et persiste les résumés mensuels (`monthSummaries`) pour un ensemble de mois,
 * en appelant `computeBase()` de `src/domain/budget.ts` (source unique de vérité).
 * Un mois sans opération active voit son résumé supprimé.
 */
export async function recomputeMonthSummaries(
  ctx: MutationCtx,
  userId: Id<'users'>,
  months: Iterable<string>,
): Promise<void> {
  const targetMonths = [...new Set(months)].sort()
  if (targetMonths.length === 0) return

  const [saved, smoothedAnns] = await Promise.all([
    loadStoredSettings(ctx, userId),
    ctx.db
      .query('annotations')
      .withIndex('by_user_smoothed', (q) => q.eq('userId', userId).gt('smoothMonths', 0))
      .collect(),
  ])
  const stored = saved ?? DEFAULT_SETTINGS
  const anyYearly = stored.planned.some((p) => p.period === 'yearly')

  // Opérations lissées actives (indexées par txId, peu nombreuses).
  const smoothedEntries: { doc: Doc<'transactions'>; smoothMonths: number }[] = []
  for (const ann of smoothedAnns) {
    if (ann.smoothMonths === undefined || ann.exceptional) continue
    const tx = await ctx.db
      .query('transactions')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', ann.txId))
      .unique()
    if (tx && !tx.superseded) smoothedEntries.push({ doc: tx, smoothMonths: ann.smoothMonths })
  }

  for (const month of targetMonths) {
    const [monthDocs, existing] = await Promise.all([
      ctx.db
        .query('transactions')
        .withIndex('by_user_month', (q) => q.eq('userId', userId).eq('superseded', false).eq('budgetMonth', month))
        .collect(),
      ctx.db
        .query('monthSummaries')
        .withIndex('by_user_month', (q) => q.eq('userId', userId).eq('month', month))
        .unique(),
    ])

    if (monthDocs.length === 0) {
      if (existing) await ctx.db.delete(existing._id)
      continue
    }

    const byId = new Map<string, Doc<'transactions'>>(monthDocs.map((d) => [d.txId, d]))
    for (const { doc, smoothMonths } of smoothedEntries) {
      if (doc.budgetMonth < month && monthsBetween(doc.budgetMonth, month) < smoothMonths) {
        byId.set(doc.txId, doc)
      }
    }
    if (anyYearly) {
      const lookbackStart = shiftMonth(month, -11)
      const prevDocs = await ctx.db
        .query('transactions')
        .withIndex('by_user_month', (q) =>
          q.eq('userId', userId).eq('superseded', false).gte('budgetMonth', lookbackStart).lt('budgetMonth', month),
        )
        .collect()
      for (const doc of prevDocs) byId.set(doc.txId, doc)
    }

    const annotations = await fetchAnnotations(ctx, userId, byId.keys())
    const { settings, exceptionalIds } = buildSettings(stored, annotations)
    const domainTxs = [...byId.values()].map(docToDomain)
    const monthDomainTxs = monthDocs.map(docToDomain)

    const base = computeBase(domainTxs, month, settings, exceptionalIds)
    const expenses = base.lines.filter((l) => l.group === 'expense')
    const categorySpent: Record<string, number> = {}
    for (const c of base.categories) {
      const value = c.actual - (c.exceptional ?? 0)
      if (value !== 0) categorySpent[c.id] = value
    }

    const summary = {
      userId,
      month,
      txCount: monthDocs.length,
      unclassifiedCount: classificationCandidates(monthDomainTxs, month, settings).length,
      cushionLeft: base.cushion.left,
      spent: expenses.reduce((s, l) => s + l.actual, 0),
      budget: expenses.reduce((s, l) => s + l.target, 0),
      expectedIncome: base.realSavings.expectedIncome,
      otherIncomeTotal: base.realSavings.otherIncome.total,
      realSavingsNet: base.realSavings.net,
      exceptionalTotal: base.exceptional.total,
      categorySpent,
      saveback: base.saveback,
    }

    if (existing) await ctx.db.replace(existing._id, summary)
    else await ctx.db.insert('monthSummaries', summary)
  }
}

/**
 * Recalcule les résumés mensuels pour tous les mois existants (ou à partir de `fromMonth`).
 * Sans `fromMonth`, vérifie aussi les mois présents dans les opérations actives.
 */
export async function recomputeAllSummaries(
  ctx: MutationCtx,
  userId: Id<'users'>,
  fromMonth?: string,
): Promise<void> {
  const existingSummaries = fromMonth
    ? await ctx.db
        .query('monthSummaries')
        .withIndex('by_user_month', (q) => q.eq('userId', userId).gte('month', fromMonth))
        .collect()
    : await ctx.db
        .query('monthSummaries')
        .withIndex('by_user_month', (q) => q.eq('userId', userId))
        .collect()

  const months = new Set(existingSummaries.map((s) => s.month))
  if (!fromMonth) {
    const activeTxs = await ctx.db
      .query('transactions')
      .withIndex('by_user_month', (q) => q.eq('userId', userId).eq('superseded', false))
      .collect()
    for (const t of activeTxs) months.add(t.budgetMonth)
  }
  await recomputeMonthSummaries(ctx, userId, months)
}

/** Mois existants impactés par une opération de `budgetMonth` lissée sur au plus `spanMonths`. */
export async function affectedMonthsFrom(
  ctx: QueryCtx,
  userId: Id<'users'>,
  budgetMonth: string,
  spanMonths: number,
): Promise<string[]> {
  if (spanMonths <= 1) return [budgetMonth]
  const last = shiftMonth(budgetMonth, spanMonths - 1)
  const existing = await ctx.db
    .query('monthSummaries')
    .withIndex('by_user_month', (q) => q.eq('userId', userId).gte('month', budgetMonth).lte('month', last))
    .collect()
  const months = new Set(existing.map((s) => s.month))
  months.add(budgetMonth)
  return [...months]
}
