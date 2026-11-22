import { ConvexError, v } from 'convex/values'
import { classificationCandidates } from '../src/domain/ai/classify'
import { txRef } from '../src/domain/ai/refs'
import { smoothingOf } from '../src/domain/budget'
import { shiftMonth } from '../src/domain/budgetMonth'
import { computeCoherence } from '../src/domain/coherence'
import { normalize, parseQuery, searchTransactions } from '../src/domain/search'
import { DEFAULT_SETTINGS, goalsOf, incomesOf, isValidRule, resolveCategory, ruleMatches } from '../src/domain/settings'
import type { BalanceSnapshot, Transaction } from '../src/domain/types'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { internalMutation, type MutationCtx, mutation, type QueryCtx, query } from './_generated/server'
import {
  annotationItemValidator,
  applyNaming,
  buildSettingsFrom,
  loadAnnotationsFor,
  reconcileAll,
  toAnnotationItem,
  toDomain,
  upsertTransactions,
} from './flows'
import { requireOwner } from './lib'
import { scheduleNaming } from './naming'
import { bank, transactionFields } from './schema'
import { loadAccountDoc, loadAccounts, loadStoredSettings } from './settings'
import { monthSummaryValidator } from './summaries'

const { txId: _txId, ...transactionInput } = transactionFields
/** Opération telle que le navigateur la produit : `id` côté domaine, `txId` en base. */
const transaction = v.object({ id: v.string(), ...transactionInput })
/** Opération enrichie de son libellé choisi et de sa description (annotations). */
const namedTransaction = v.object({
  id: v.string(),
  ...transactionInput,
  customLabel: v.optional(v.string()),
  description: v.optional(v.string()),
})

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
const accountStat = v.object({ account, minDate: v.string(), maxDate: v.string() })

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  return (ty - fy) * 12 + (tm - fm)
}

/** Historique des imports, derniers soldes connus, résumés mensuels et bornes par compte. */
export const meta = query({
  args: {},
  returns: v.object({
    imports: v.array(
      v.object({ id: v.string(), importedAt: v.string(), added: v.number(), duplicates: v.number(), ...importMeta }),
    ),
    balances: v.array(balance),
    monthSummaries: v.array(monthSummaryValidator),
    accountStats: v.array(accountStat),
  }),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const [imports, balances, summaries, accounts] = await Promise.all([
      ctx.db
        .query('imports')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .order('desc')
        .collect(),
      ctx.db
        .query('balances')
        .withIndex('by_user_account', (q) => q.eq('userId', userId))
        .collect(),
      ctx.db
        .query('monthSummaries')
        .withIndex('by_user_month', (q) => q.eq('userId', userId))
        .collect(),
      loadAccounts(ctx, userId),
    ])

    // Bornes min/max par compte via l'index `by_user_account` (quelques docs par compte seulement).
    const accountStats: { account: string; minDate: string; maxDate: string }[] = []
    for (const acc of accounts) {
      const [firstDocs, lastDocs] = await Promise.all([
        ctx.db
          .query('transactions')
          .withIndex('by_user_account', (q) => q.eq('userId', userId).eq('account', acc.id))
          .order('asc')
          .filter((q) => q.eq(q.field('superseded'), false))
          .take(5),
        ctx.db
          .query('transactions')
          .withIndex('by_user_account', (q) => q.eq('userId', userId).eq('account', acc.id))
          .order('desc')
          .filter((q) => q.eq(q.field('superseded'), false))
          .take(5),
      ])
      if (firstDocs.length === 0) continue
      const dates = [...firstDocs, ...lastDocs].map((d) => d.date).sort()
      accountStats.push({ account: acc.id, minDate: dates[0], maxDate: dates.at(-1)! })
    }

    return {
      imports: imports.map(({ _id, _creationTime, userId: _owner, ...rest }) => ({ id: _id, ...rest })),
      balances: balances.map(({ account: acc, amount, asOf }) => ({ account: acc, amount, asOf })),
      monthSummaries: summaries.map(({ _id, _creationTime, userId: _owner, ...rest }) => rest),
      accountStats,
    }
  },
})

/**
 * Vue mensuelle pour l'Aperçu : opérations actives du mois + lissées actives couvrant le mois
 * + paiements de dépenses prévues annuelles des 11 mois précédents + exceptionnelles depuis janvier.
 */
export const monthView = query({
  args: { month: v.string() },
  returns: v.object({
    transactions: v.array(namedTransaction),
    ytdExceptional: v.array(namedTransaction),
    annotations: v.array(annotationItemValidator),
  }),
  handler: async (ctx, { month }) => {
    const userId = await requireOwner(ctx)
    const [monthDocs, smoothedAnns, exceptionalAnns, saved] = await Promise.all([
      ctx.db
        .query('transactions')
        .withIndex('by_user_month', (q) => q.eq('userId', userId).eq('superseded', false).eq('budgetMonth', month))
        .collect(),
      ctx.db
        .query('annotations')
        .withIndex('by_user_smoothed', (q) => q.eq('userId', userId).gt('smoothMonths', 0))
        .collect(),
      ctx.db
        .query('annotations')
        .withIndex('by_user_exceptional', (q) => q.eq('userId', userId).eq('exceptional', true))
        .collect(),
      loadStoredSettings(ctx, userId),
    ])

    const stored = saved ?? DEFAULT_SETTINGS
    const txById = new Map<string, Doc<'transactions'>>(monthDocs.map((d) => [d.txId, d]))

    // Lissées actives couvrant `month`.
    for (const ann of smoothedAnns) {
      if (ann.smoothMonths === undefined || ann.exceptional || txById.has(ann.txId)) continue
      const doc = await ctx.db
        .query('transactions')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', ann.txId))
        .unique()
      if (doc && !doc.superseded && doc.budgetMonth < month && monthsBetween(doc.budgetMonth, month) < ann.smoothMonths) {
        txById.set(doc.txId, doc)
      }
    }

    // Dépenses prévues annuelles des 11 mois précédents (uniquement si le budget en déclare).
    if (stored.planned.some((p) => p.period === 'yearly')) {
      const lookbackStart = shiftMonth(month, -11)
      const prevDocs = await ctx.db
        .query('transactions')
        .withIndex('by_user_month', (q) =>
          q.eq('userId', userId).eq('superseded', false).gte('budgetMonth', lookbackStart).lt('budgetMonth', month),
        )
        .collect()
      const prevAnns = await loadAnnotationsFor(ctx, userId, prevDocs.map((d) => d.txId))
      const { settings: prevSettings, exceptionalIds: prevExc } = buildSettingsFrom(saved, prevAnns)
      for (const doc of prevDocs) {
        if (txById.has(doc.txId) || prevExc.has(doc.txId)) continue
        if (smoothingOf(toDomain(doc), prevSettings) !== undefined) txById.set(doc.txId, doc)
      }
    }

    // Exceptionnelles depuis janvier jusqu'à `month` (pour le détail YTD).
    const yearStart = `${month.slice(0, 4)}-01`
    const ytdExcDocs: Doc<'transactions'>[] = []
    for (const ann of exceptionalAnns) {
      const doc =
        txById.get(ann.txId) ??
        (await ctx.db
          .query('transactions')
          .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', ann.txId))
          .unique())
      if (doc && !doc.superseded && doc.budgetMonth >= yearStart && doc.budgetMonth <= month) {
        ytdExcDocs.push(doc)
      }
    }

    const allIds = new Set([...txById.keys(), ...ytdExcDocs.map((d) => d.txId)])
    const annotations = await loadAnnotationsFor(ctx, userId, allIds)
    return {
      transactions: applyNaming([...txById.values()].map(toDomain), annotations),
      ytdExceptional: applyNaming(ytdExcDocs.map(toDomain), annotations),
      annotations: annotations.map(toAnnotationItem),
    }
  },
})

/** Pagination chronologique par mois budgétaires pour la vue Opérations. */
export const listByMonths = query({
  args: {
    months: v.array(v.string()),
    account: v.optional(v.string()),
    hideInternal: v.optional(v.boolean()),
  },
  returns: v.object({
    transactions: v.array(namedTransaction),
    annotations: v.array(annotationItemValidator),
  }),
  handler: async (ctx, { months, account: accountFilter, hideInternal }) => {
    const userId = await requireOwner(ctx)
    const uniqueMonths = [...new Set(months)]
    const groups = await Promise.all(
      uniqueMonths.map((m) =>
        ctx.db
          .query('transactions')
          .withIndex('by_user_month', (q) => q.eq('userId', userId).eq('superseded', false).eq('budgetMonth', m))
          .collect(),
      ),
    )
    const docs = groups.flat().filter((d) => {
      if (accountFilter && d.account !== accountFilter) return false
      if (hideInternal && d.flow === 'internal') return false
      return true
    })
    const annotations = await loadAnnotationsFor(ctx, userId, docs.map((d) => d.txId))
    return {
      transactions: applyNaming(docs.map(toDomain), annotations),
      annotations: annotations.map(toAnnotationItem),
    }
  },
})

export async function runServerSearch(
  ctx: QueryCtx,
  userId: Id<'users'>,
  args: {
    query: string
    account?: string
    categoryId?: string
    hideInternal?: boolean
    onlyOutside?: boolean
  },
): Promise<{ transactions: Transaction[]; annotations: Doc<'annotations'>[] }> {
  const [saved, lastSummary] = await Promise.all([
    loadStoredSettings(ctx, userId),
    ctx.db
      .query('monthSummaries')
      .withIndex('by_user_month', (q) => q.eq('userId', userId))
      .order('desc')
      .first(),
  ])
  const stored = saved ?? DEFAULT_SETTINGS
  const latestMonth = lastSummary?.month ?? new Date().toISOString().slice(0, 7)
  const parsed = parseQuery(args.query, latestMonth)

  // Mots qui pourraient désigner un compte, une catégorie ou une ligne (absents de `searchText`).
  const metaText = normalize(
    [
      ...(stored.accounts ?? []).map((a) => a.name),
      ...stored.categories.map((c) => c.name),
      ...stored.planned.map((p) => p.name),
      ...incomesOf(stored).map((i) => i.name),
      ...goalsOf(stored).map((g) => g.name),
    ].join(' '),
  )
  const wordsMatchMeta = parsed.words.some((w) => metaText.includes(w))

  let docs: Doc<'transactions'>[]
  if (parsed.words.length > 0 && !wordsMatchMeta) {
    docs = await ctx.db
      .query('transactions')
      .withSearchIndex('search_text', (q) => {
        let s = q.search('searchText', parsed.words.join(' ')).eq('userId', userId).eq('superseded', false)
        if (args.account) s = s.eq('account', args.account)
        if (parsed.periods.length === 1 && parsed.periods[0].length === 7) s = s.eq('budgetMonth', parsed.periods[0])
        return s
      })
      .take(500)
  } else if (parsed.periods.length > 0) {
    const groups = await Promise.all(
      parsed.periods.map((p) =>
        p.length === 7
          ? ctx.db
              .query('transactions')
              .withIndex('by_user_month', (q) => q.eq('userId', userId).eq('superseded', false).eq('budgetMonth', p))
              .collect()
          : ctx.db
              .query('transactions')
              .withIndex('by_user_month', (q) =>
                q.eq('userId', userId).eq('superseded', false).gte('budgetMonth', `${p}-01`).lte('budgetMonth', `${p}-12`),
              )
              .collect(),
      ),
    )
    const dedup = new Map<string, Doc<'transactions'>>()
    for (const d of groups.flat()) dedup.set(d.txId, d)
    docs = [...dedup.values()]
  } else if (args.account) {
    docs = (
      await ctx.db
        .query('transactions')
        .withIndex('by_user_account', (q) => q.eq('userId', userId).eq('account', args.account!))
        .collect()
    ).filter((d) => !d.superseded)
  } else if (args.onlyOutside) {
    const [exc, sm] = await Promise.all([
      ctx.db
        .query('annotations')
        .withIndex('by_user_exceptional', (q) => q.eq('userId', userId).eq('exceptional', true))
        .collect(),
      ctx.db
        .query('annotations')
        .withIndex('by_user_smoothed', (q) => q.eq('userId', userId).gt('smoothMonths', 0))
        .collect(),
    ])
    const ids = [...new Set([...exc, ...sm].map((a) => a.txId))]
    const fetched = await Promise.all(
      ids.map((txId) =>
        ctx.db.query('transactions').withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId)).unique(),
      ),
    )
    docs = fetched.filter((d): d is Doc<'transactions'> => d !== null && !d.superseded)
  } else {
    docs = await ctx.db
      .query('transactions')
      .withIndex('by_user_date', (q) => q.eq('userId', userId).eq('superseded', false))
      .order('desc')
      .take(2000)
  }

  const annotations = await loadAnnotationsFor(ctx, userId, docs.map((d) => d.txId))
  const { settings, exceptionalIds } = buildSettingsFrom(saved, annotations)
  const named = applyNaming(docs.map(toDomain), annotations)

  let matched = args.query.trim() ? searchTransactions(named, settings, args.query) : named
  if (args.account) matched = matched.filter((t) => t.account === args.account)
  if (args.hideInternal) matched = matched.filter((t) => t.flow !== 'internal')
  if (args.categoryId) matched = matched.filter((t) => resolveCategory(t, settings).categoryId === args.categoryId)
  if (args.onlyOutside) matched = matched.filter((t) => exceptionalIds.has(t.id) || settings.smoothing[t.id] !== undefined)

  const matchedIds = new Set(matched.map((t) => t.id))
  return {
    transactions: matched,
    annotations: annotations.filter((a) => matchedIds.has(a.txId)),
  }
}

/** Recherche globale serveur : `searchIndex` + pré-filtrage indexé + DSL `searchTransactions()`. */
export const search = query({
  args: {
    query: v.string(),
    account: v.optional(v.string()),
    categoryId: v.optional(v.string()),
    hideInternal: v.optional(v.boolean()),
    onlyOutside: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    transactions: v.array(namedTransaction),
    annotations: v.array(annotationItemValidator),
    total: v.number(),
  }),
  handler: async (ctx, { limit, ...args }) => {
    const userId = await requireOwner(ctx)
    const { transactions, annotations } = await runServerSearch(ctx, userId, args)
    const sliced = limit !== undefined ? transactions.slice(0, limit) : transactions
    const keptIds = new Set(sliced.map((t) => t.id))
    return {
      transactions: sliced,
      annotations: annotations.filter((a) => keptIds.has(a.txId)).map(toAnnotationItem),
      total: transactions.length,
    }
  },
})

/** Recherche rapide pour la palette ⌘K : compteur total + 6 premiers résultats. */
export const quickSearch = query({
  args: { query: v.string() },
  returns: v.object({
    total: v.number(),
    items: v.array(namedTransaction),
  }),
  handler: async (ctx, { query: q }) => {
    const userId = await requireOwner(ctx)
    if (!q.trim()) return { total: 0, items: [] }
    const { transactions } = await runServerSearch(ctx, userId, { query: q })
    return { total: transactions.length, items: transactions.slice(0, 6) }
  },
})

/** Aperçu des opérations concernées par un brouillon de règle : compteur total + 5 exemples récents. */
export const previewRule = query({
  args: {
    contains: v.optional(v.string()),
    merchant: v.optional(v.string()),
    amount: v.optional(v.number()),
    account: v.optional(v.string()),
    mcc: v.optional(v.array(v.string())),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    total: v.number(),
    sample: v.array(namedTransaction),
  }),
  handler: async (ctx, { limit, ...args }) => {
    const userId = await requireOwner(ctx)
    const rule = {
      categoryId: '',
      contains: args.contains?.trim() || undefined,
      merchant: args.merchant?.trim() || undefined,
      amount: args.amount,
      account: args.account,
      mcc: args.mcc && args.mcc.length > 0 ? args.mcc : undefined,
    }
    if (!isValidRule(rule)) return { total: 0, sample: [] }

    const searchTerm = rule.merchant ?? (rule.contains && rule.contains.length >= 3 ? rule.contains : undefined)
    const normalizedSearch = searchTerm ? normalize(searchTerm) : ''

    let docs: Doc<'transactions'>[]
    if (normalizedSearch) {
      docs = await ctx.db
        .query('transactions')
        .withSearchIndex('search_text', (q) => {
          let s = q.search('searchText', normalizedSearch).eq('userId', userId).eq('superseded', false)
          if (rule.account) s = s.eq('account', rule.account)
          return s
        })
        .take(1000)
    } else if (rule.account) {
      docs = (
        await ctx.db
          .query('transactions')
          .withIndex('by_user_account', (q) => q.eq('userId', userId).eq('account', rule.account!))
          .collect()
      ).filter((d) => !d.superseded)
    } else {
      docs = await ctx.db
        .query('transactions')
        .withIndex('by_user_date', (q) => q.eq('userId', userId).eq('superseded', false))
        .order('desc')
        .take(2000)
    }

    const matched = docs
      .map(toDomain)
      .filter((t) => ruleMatches(t, rule))
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))

    const maxSample = Math.max(0, Math.min(limit ?? 5, 20))
    const top = matched.slice(0, maxSample)
    const annotations = top.length > 0 ? await loadAnnotationsFor(ctx, userId, top.map((t) => t.id)) : []
    return {
      total: matched.length,
      sample: applyNaming(top, annotations),
    }
  },
})

/** Opérations actives des comptes d'épargne (`savings`) et de placement (`investment`) d'un utilisateur. */
export async function loadSavingsTransactionsForUser(ctx: QueryCtx, userId: Id<'users'>): Promise<Transaction[]> {
  const accounts = (await loadAccounts(ctx, userId)).filter((a) => a.type === 'savings' || a.type === 'investment')
  const groups = await Promise.all(
    accounts.map((acc) =>
      ctx.db
        .query('transactions')
        .withIndex('by_user_account', (q) => q.eq('userId', userId).eq('account', acc.id))
        .collect(),
    ),
  )
  return groups
    .flat()
    .filter((d) => !d.superseded)
    .map(toDomain)
}

/** Opérations actives des comptes d'épargne (`savings`) et de placement (`investment`). */
export const savingsTransactions = query({
  args: {},
  returns: v.array(transaction),
  handler: async (ctx) => loadSavingsTransactionsForUser(ctx, await requireOwner(ctx)),
})

/** Lecture unitaire d'une opération et de son annotation pour un utilisateur. */
export async function loadTransactionById(
  ctx: QueryCtx,
  userId: Id<'users'>,
  txId: string,
): Promise<{ transaction: Transaction; annotation: Doc<'annotations'> | null } | null> {
  const [doc, ann] = await Promise.all([
    ctx.db.query('transactions').withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId)).unique(),
    ctx.db.query('annotations').withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId)).unique(),
  ])
  if (!doc) return null
  const [named] = applyNaming([toDomain(doc)], ann ? [ann] : [])
  return { transaction: named, annotation: ann }
}

/** Lecture unitaire d'une opération et de son annotation (`TransactionSheet`). */
export const byId = query({
  args: { txId: v.string() },
  returns: v.union(
    v.object({
      transaction: namedTransaction,
      annotation: v.union(annotationItemValidator, v.null()),
    }),
    v.null(),
  ),
  handler: async (ctx, { txId }) => {
    const result = await loadTransactionById(ctx, await requireOwner(ctx), txId)
    if (!result) return null
    return { transaction: result.transaction, annotation: result.annotation ? toAnnotationItem(result.annotation) : null }
  },
})

/** Résolution d'opérations par leurs références courtes FNV-1a (blocs du copilote). */
export const byRefs = query({
  args: { refs: v.array(v.string()) },
  returns: v.object({
    transactions: v.array(namedTransaction),
    annotations: v.array(annotationItemValidator),
  }),
  handler: async (ctx, { refs }) => {
    const userId = await requireOwner(ctx)
    const wanted = new Set(refs)
    if (wanted.size === 0) return { transactions: [], annotations: [] }

    const found: Doc<'transactions'>[] = []
    const matchedRefs = new Set<string>()
    for await (const doc of ctx.db
      .query('transactions')
      .withIndex('by_user_date', (q) => q.eq('userId', userId).eq('superseded', false))
      .order('desc')) {
      const ref = txRef(doc.txId)
      if (wanted.has(ref)) {
        found.push(doc)
        matchedRefs.add(ref)
        if (matchedRefs.size === wanted.size) break
      }
    }
    const annotations = await loadAnnotationsFor(ctx, userId, found.map((d) => d.txId))
    return {
      transactions: applyNaming(found.map(toDomain), annotations),
      annotations: annotations.map(toAnnotationItem),
    }
  },
})

/** Opérations à classer d'un utilisateur : pour un mois donné, ou les mois où `unclassifiedCount > 0`. */
export async function loadUnclassifiedForUser(
  ctx: QueryCtx,
  userId: Id<'users'>,
  month?: string,
): Promise<{ transactions: Transaction[]; annotations: Doc<'annotations'>[] }> {
  const saved = await loadStoredSettings(ctx, userId)
  let months: string[]
  if (month) {
    months = [month]
  } else {
    const summaries = await ctx.db
      .query('monthSummaries')
      .withIndex('by_user_month', (q) => q.eq('userId', userId))
      .collect()
    months = summaries.filter((s) => s.unclassifiedCount > 0).map((s) => s.month)
  }
  if (months.length === 0) return { transactions: [], annotations: [] }

  const groups = await Promise.all(
    months.map((m) =>
      ctx.db
        .query('transactions')
        .withIndex('by_user_month', (q) => q.eq('userId', userId).eq('superseded', false).eq('budgetMonth', m))
        .collect(),
    ),
  )
  const docs = groups.flat()
  const annotations = await loadAnnotationsFor(ctx, userId, docs.map((d) => d.txId))
  const { settings } = buildSettingsFrom(saved, annotations)
  const candidates = classificationCandidates(docs.map(toDomain), month, settings)
  const candidateIds = new Set(candidates.map((t) => t.id))
  const candidateAnns = annotations.filter((a) => candidateIds.has(a.txId))
  return {
    transactions: applyNaming(candidates, candidateAnns),
    annotations: candidateAnns,
  }
}

/** Opérations à classer : pour un mois donné, ou uniquement les mois où `unclassifiedCount > 0`. */
export const unclassified = query({
  args: { month: v.optional(v.string()) },
  returns: v.object({
    transactions: v.array(namedTransaction),
    annotations: v.array(annotationItemValidator),
  }),
  handler: async (ctx, { month }) => {
    const { transactions, annotations } = await loadUnclassifiedForUser(ctx, await requireOwner(ctx), month)
    return { transactions, annotations: annotations.map(toAnnotationItem) }
  },
})

/** Export complet ponctuel (CSV / sauvegarde JSON), jamais souscrit en temps réel. */
export const exportAll = query({
  args: {},
  returns: v.object({
    transactions: v.array(namedTransaction),
    annotations: v.array(annotationItemValidator),
  }),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const [docs, annotations] = await Promise.all([
      ctx.db
        .query('transactions')
        .withIndex('by_user_month', (q) => q.eq('userId', userId).eq('superseded', false))
        .collect(),
      ctx.db
        .query('annotations')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId))
        .collect(),
    ])
    return {
      transactions: applyNaming(docs.map(toDomain), annotations),
      annotations: annotations.map(toAnnotationItem),
    }
  },
})

const coherenceGapValidator = v.object({
  from: v.string(),
  to: v.string(),
  expectedDelta: v.number(),
  actualDelta: v.number(),
  discrepancy: v.number(),
})

const accountCoherenceValidator = v.object({
  account,
  name: v.string(),
  status: v.union(v.literal('ok'), v.literal('mismatch'), v.literal('unverified')),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
  snapshotCount: v.number(),
  checkedIntervals: v.number(),
  totalDiscrepancy: v.number(),
  gaps: v.array(coherenceGapValidator),
  importMismatches: v.array(v.string()),
})

const orphanTransferValidator = v.object({
  txId: v.string(),
  account,
  date: v.string(),
  amount: v.number(),
  label: v.string(),
  staleOtherAccount: v.boolean(),
})

const balanceBridgeValidator = v.object({
  from: v.string(),
  to: v.string(),
  months: v.array(v.string()),
  cashDelta: v.number(),
  netInvestment: v.number(),
  cutoffDelta: v.number(),
  smoothingDelta: v.number(),
  residual: v.number(),
  realSavings: v.number(),
})

/** Rapport de cohérence comptable (soldes par compte, virements orphelins, pont épargne réelle). */
export const coherence = query({
  args: { today: v.optional(v.string()) },
  returns: v.object({
    accounts: v.array(accountCoherenceValidator),
    orphans: v.array(orphanTransferValidator),
    bridge: v.union(balanceBridgeValidator, v.null()),
    hasIssues: v.boolean(),
    issueCount: v.number(),
  }),
  handler: async (ctx, { today }) => {
    const userId = await requireOwner(ctx)
    const [docs, accounts, snapshots, imports, saved, annotations] = await Promise.all([
      ctx.db
        .query('transactions')
        .withIndex('by_user_month', (q) => q.eq('userId', userId).eq('superseded', false))
        .collect(),
      loadAccounts(ctx, userId),
      ctx.db
        .query('balanceSnapshots')
        .withIndex('by_user_account_date', (q) => q.eq('userId', userId))
        .collect(),
      ctx.db
        .query('imports')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect(),
      loadStoredSettings(ctx, userId),
      ctx.db
        .query('annotations')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId))
        .collect(),
    ])
    const { settings, exceptionalIds } = buildSettingsFrom(saved, annotations)
    const transactions = applyNaming(docs.map(toDomain), annotations)
    return computeCoherence({
      transactions,
      accounts,
      snapshots: snapshots.map(({ account: acc, asOf, amount, source, balanceType }) => ({
        account: acc,
        asOf,
        amount,
        source,
        ...(balanceType !== undefined ? { balanceType } : {}),
      })),
      imports: imports.map(({ accounts: accs, balanceCheck }) => ({
        accounts: accs,
        ...(balanceCheck !== undefined ? { balanceCheck } : {}),
      })),
      settings,
      exceptionalIds,
      today: today ?? new Date().toISOString().slice(0, 10),
    })
  },
})

/**
 * Enregistre un relevé déjà lu par le navigateur. Une opération connue est mise à jour
 * (le dernier export fait foi) ; les flux, mois budgétaires et résumés sont mis à jour à l'écriture.
 */
export const importFile = mutation({
  args: {
    ...importMeta,
    transactions: v.array(transaction),
    closingBalances: v.array(balance),
    balanceSnapshots: v.optional(v.array(balance)),
  },
  returns: v.object({ added: v.number(), duplicates: v.number() }),
  handler: async (ctx, { transactions: incoming, closingBalances, balanceSnapshots, ...file }) => {
    const userId = await requireOwner(ctx)
    const added = await upsertTransactions(ctx, userId, incoming)
    await setBalances(ctx, userId, closingBalances)
    const snapshots = balanceSnapshots && balanceSnapshots.length > 0 ? balanceSnapshots : closingBalances
    await upsertBalanceSnapshots(
      ctx,
      userId,
      snapshots.map((b) => ({ account: b.account, asOf: b.asOf, amount: b.amount, source: 'csv' })),
    )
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

    await upsertTransactions(ctx, userId, args.transactions, { skipSummaries: true })
    await setBalances(ctx, userId, args.closingBalances)
    await upsertBalanceSnapshots(
      ctx,
      userId,
      args.closingBalances.map((b) => ({ account: b.account, asOf: b.asOf, amount: b.amount, source: 'csv' })),
    )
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
    await reconcileAll(ctx, userId, { updateSuperseded: true, updateBudgetMonths: true })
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

export async function upsertBalanceSnapshots(
  ctx: MutationCtx,
  userId: Id<'users'>,
  snapshots: readonly BalanceSnapshot[],
): Promise<void> {
  for (const s of snapshots) {
    const known = await ctx.db
      .query('balanceSnapshots')
      .withIndex('by_user_account_date', (q) =>
        q.eq('userId', userId).eq('account', s.account).eq('asOf', s.asOf),
      )
      .unique()
    const payload = {
      amount: s.amount,
      source: s.source,
      ...(s.balanceType !== undefined ? { balanceType: s.balanceType } : {}),
    }
    if (!known) await ctx.db.insert('balanceSnapshots', { userId, account: s.account, asOf: s.asOf, ...payload })
    else await ctx.db.patch(known._id, payload)
  }
}

async function wipe(ctx: MutationCtx, userId: Id<'users'>): Promise<void> {
  const [transactions, imports, balances, snapshots, summaries] = await Promise.all([
    ctx.db.query('transactions').withIndex('by_user_txId', (q) => q.eq('userId', userId)).collect(),
    ctx.db.query('imports').withIndex('by_user', (q) => q.eq('userId', userId)).collect(),
    ctx.db.query('balances').withIndex('by_user_account', (q) => q.eq('userId', userId)).collect(),
    ctx.db.query('balanceSnapshots').withIndex('by_user_account_date', (q) => q.eq('userId', userId)).collect(),
    ctx.db.query('monthSummaries').withIndex('by_user_month', (q) => q.eq('userId', userId)).collect(),
  ])
  for (const doc of [...transactions, ...imports, ...balances, ...snapshots, ...summaries]) await ctx.db.delete(doc._id)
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
    const found = await loadAccountDoc(ctx, userId, id)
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
    const accounts = await loadAccounts(ctx, userId)
    if (accounts.some((a) => a.id === id)) return []
    const transactions = await ctx.db
      .query('transactions')
      .withIndex('by_user_account', (q) => q.eq('userId', userId).eq('account', id))
      .collect()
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
    const snapshots = await ctx.db
      .query('balanceSnapshots')
      .withIndex('by_user_account_date', (q) => q.eq('userId', userId).eq('account', id))
      .collect()
    for (const s of snapshots) await ctx.db.delete(s._id)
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
    if (transactions.length > 0) {
      await reconcileAll(ctx, userId, { updateBudgetMonths: true })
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
