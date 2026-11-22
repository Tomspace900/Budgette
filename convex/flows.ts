import { v } from 'convex/values'
import type { Account } from '../src/domain/accounts'
import { budgetMonthOf, shiftMonth } from '../src/domain/budgetMonth'
import { isSynced } from '../src/domain/enableBanking'
import { type Naming, withNaming } from '../src/domain/labels'
import { matchMerchant } from '../src/domain/merchants'
import { reconcile } from '../src/domain/reconcile'
import { withSalaries } from '../src/domain/salary'
import { normalize } from '../src/domain/search'
import { DEFAULT_SETTINGS, isReferenceIncome, type Settings, withAccountRules } from '../src/domain/settings'
import type { Transaction, TxKind } from '../src/domain/types'
import type { Doc, Id } from './_generated/dataModel'
import { internalMutation, type MutationCtx, type QueryCtx } from './_generated/server'
import { loadAccounts, loadOwnerNames, loadStoredSettings } from './settings'
import { recomputeAllSummaries, recomputeMonthSummaries } from './summaries'

export const annotationItemValidator = v.object({
  txId: v.string(),
  assignment: v.optional(v.string()),
  planned: v.optional(v.string()),
  exceptional: v.optional(v.boolean()),
  smoothMonths: v.optional(v.number()),
  aiAccepted: v.optional(v.boolean()),
  label: v.optional(v.string()),
  description: v.optional(v.string()),
})

export interface AnnotationItem {
  txId: string
  assignment?: string
  planned?: string
  exceptional?: boolean
  smoothMonths?: number
  aiAccepted?: boolean
  label?: string
  description?: string
}

export function toAnnotationItem(a: Doc<'annotations'>): AnnotationItem {
  return {
    txId: a.txId,
    ...(a.assignment !== undefined ? { assignment: a.assignment } : {}),
    ...(a.planned !== undefined ? { planned: a.planned } : {}),
    ...(a.exceptional !== undefined ? { exceptional: a.exceptional } : {}),
    ...(a.smoothMonths !== undefined ? { smoothMonths: a.smoothMonths } : {}),
    ...(a.aiAccepted !== undefined ? { aiAccepted: a.aiAccepted } : {}),
    ...(a.label !== undefined ? { label: a.label } : {}),
    ...(a.description !== undefined ? { description: a.description } : {}),
  }
}

export function toDomain(doc: Doc<'transactions'>): Transaction {
  const { _id, _creationTime, userId: _owner, txId, superseded: _sup, searchText: _st, ...rest } = doc
  return { id: txId, ...rest }
}

/** Texte normalisé (sans accents ni casse) pour l'index de recherche plein texte. */
export function buildSearchText(
  t: { label: string; rawLabel: string; kind?: TxKind },
  naming?: { label?: string; description?: string } | null,
): string {
  return normalize([t.label, naming?.label, matchMerchant(t)?.name, naming?.description, t.rawLabel].filter(Boolean).join(' '))
}

/**
 * Une seule source par compte (`oneSourcePerAccount`) : avant la date de bascule, les relevés ;
 * à partir d'elle, la banque. Sans date de bascule, les relevés seuls.
 */
export function isSuperseded(
  t: Pick<Transaction, 'id' | 'account' | 'bookedOn'>,
  accounts: readonly Pick<Account, 'id' | 'syncFrom'>[],
): boolean {
  const syncFrom = accounts.find((a) => a.id === t.account)?.syncFrom
  if (syncFrom === undefined) return isSynced(t)
  return isSynced(t) ? t.bookedOn < syncFrom : t.bookedOn >= syncFrom
}

/** Charge les annotations correspondant à un ensemble d'identifiants d'opérations (lookups indexés). */
export async function loadAnnotationsFor(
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

/** Applique les libellés choisis et descriptions issus des annotations sur une liste d'opérations. */
export function applyNaming(transactions: Transaction[], annotations: Doc<'annotations'>[]): Transaction[] {
  const naming = new Map<string, Naming>(
    annotations.flatMap((a) => (a.label || a.description ? [[a.txId, { label: a.label, description: a.description }] as const] : [])),
  )
  return withNaming(transactions, naming)
}

/** Assemble `Settings` complet à partir des réglages stockés et des annotations chargées. */
export function buildSettingsFrom(
  stored: Awaited<ReturnType<typeof loadStoredSettings>>,
  annotations: Doc<'annotations'>[],
): { settings: Settings; exceptionalIds: Set<string> } {
  const base = stored ?? DEFAULT_SETTINGS
  const settings: Settings = {
    ...base,
    ...withAccountRules(base),
    assignments: Object.fromEntries(annotations.flatMap((a) => (a.assignment ? [[a.txId, a.assignment]] : []))),
    plannedLinks: Object.fromEntries(annotations.flatMap((a) => (a.planned !== undefined ? [[a.txId, a.planned]] : []))),
    smoothing: Object.fromEntries(annotations.flatMap((a) => (a.smoothMonths !== undefined ? [[a.txId, a.smoothMonths]] : []))),
  }
  const exceptionalIds = new Set(annotations.filter((a) => a.exceptional).map((a) => a.txId))
  return { settings, exceptionalIds }
}

function shiftDays(date: string, delta: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

/**
 * Ajoute ou met à jour les opérations reçues (lookups ciblés `by_user_txId`), calcule
 * `superseded`, `searchText`, `budgetMonth`, réconcilie les flux sur la fenêtre `[minDate-3j, maxDate+3j]`
 * (avec marge de contexte ±6j pour préserver les paires en bord de fenêtre), puis met à jour
 * `monthSummaries` pour les mois touchés.
 */
export async function upsertTransactions(
  ctx: MutationCtx,
  userId: Id<'users'>,
  incoming: Transaction[],
  options?: { skipSummaries?: boolean },
): Promise<number> {
  if (incoming.length === 0) return 0

  const [accounts, ownerNames, saved] = await Promise.all([
    loadAccounts(ctx, userId),
    loadOwnerNames(ctx, userId),
    loadStoredSettings(ctx, userId),
  ])
  const stored = saved ?? DEFAULT_SETTINGS
  const baseSettings = { ...stored, ...withAccountRules(stored) }

  let added = 0
  const touchedMonths = new Set<string>()
  let minDate = ''
  let maxDate = ''

  // Déduplique au sein du même lot (le dernier fait foi).
  const byId = new Map<string, Transaction>()
  for (const t of incoming) byId.set(t.id, t)

  for (const t of byId.values()) {
    const { id, customLabel: _cl, description: _desc, share: _sh, ...fields } = t
    const [doc, ann] = await Promise.all([
      ctx.db
        .query('transactions')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', id))
        .unique(),
      ctx.db
        .query('annotations')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', id))
        .unique(),
    ])

    const superseded = isSuperseded(t, accounts)
    const searchText = buildSearchText(fields, ann)
    const txSettings: Settings = {
      ...baseSettings,
      assignments: ann?.assignment ? { [id]: ann.assignment } : {},
      plannedLinks: ann?.planned !== undefined ? { [id]: ann.planned } : {},
      smoothing: {},
    }
    const budgetMonth = budgetMonthOf(fields.date, isReferenceIncome(t, txSettings))
    const nextRecord = { userId, txId: id, ...fields, budgetMonth, superseded, searchText }

    if (!doc) {
      added++
      await ctx.db.insert('transactions', nextRecord)
      if (!superseded) {
        touchedMonths.add(budgetMonth)
        if (!minDate || fields.date < minDate) minDate = fields.date
        if (!maxDate || fields.date > maxDate) maxDate = fields.date
      }
    } else {
      const prevDomain = toDomain(doc)
      const nextDomain: Transaction = { id, ...fields, budgetMonth }
      const changed =
        doc.superseded !== superseded ||
        doc.searchText !== searchText ||
        JSON.stringify(prevDomain) !== JSON.stringify(nextDomain)
      if (changed) {
        await ctx.db.replace(doc._id, nextRecord)
        touchedMonths.add(doc.budgetMonth)
        touchedMonths.add(budgetMonth)
        if (!doc.superseded || !superseded) {
          const dMin = doc.date < fields.date ? doc.date : fields.date
          const dMax = doc.date > fields.date ? doc.date : fields.date
          if (!minDate || dMin < minDate) minDate = dMin
          if (!maxDate || dMax > maxDate) maxDate = dMax
        }
      }
    }
  }

  // Réconciliation incrémentale sur la fenêtre [minDate - 3j, maxDate + 3j]
  // (chargée sur ±6j pour ne pas casser les paires existantes aux bornes).
  if (minDate && maxDate) {
    const windowMonths = await reconcileWindow(ctx, userId, minDate, maxDate, accounts, ownerNames, baseSettings)
    for (const m of windowMonths) touchedMonths.add(m)
  }

  if (!options?.skipSummaries && touchedMonths.size > 0) {
    // Si des dépenses prévues annuelles existent, un paiement peut se lisser sur les 11 mois suivants existants.
    if (stored.planned.some((p) => p.period === 'yearly')) {
      const months = [...touchedMonths].sort()
      const first = months[0]
      const last = shiftMonth(months.at(-1)!, 11)
      const existing = await ctx.db
        .query('monthSummaries')
        .withIndex('by_user_month', (q) => q.eq('userId', userId).gte('month', first).lte('month', last))
        .collect()
      for (const s of existing) touchedMonths.add(s.month)
    }
    await recomputeMonthSummaries(ctx, userId, touchedMonths)
  }

  return added
}

/**
 * Réconcilie les flux sur la fenêtre autour de `[minDate, maxDate]` (contexte ±6j).
 * Met à jour uniquement les opérations dont `flow`, `pairedWith` ou `budgetMonth` changent.
 */
export async function reconcileWindow(
  ctx: MutationCtx,
  userId: Id<'users'>,
  minDate: string,
  maxDate: string,
  accounts?: Account[],
  ownerNames?: string[],
  baseSettings?: Omit<Settings, 'assignments' | 'plannedLinks' | 'smoothing'>,
): Promise<Set<string>> {
  const from = shiftDays(minDate, -6)
  const to = shiftDays(maxDate, 6)
  const [docs, accs, names, saved] = await Promise.all([
    ctx.db
      .query('transactions')
      .withIndex('by_user_date', (q) => q.eq('userId', userId).eq('superseded', false).gte('date', from).lte('date', to))
      .collect(),
    accounts ? Promise.resolve(accounts) : loadAccounts(ctx, userId),
    ownerNames ? Promise.resolve(ownerNames) : loadOwnerNames(ctx, userId),
    baseSettings ? Promise.resolve(null) : loadStoredSettings(ctx, userId),
  ])
  if (docs.length === 0) return new Set()

  const stored = saved ?? DEFAULT_SETTINGS
  const resolvedBase = baseSettings ?? { ...stored, ...withAccountRules(stored) }
  const reconciled = reconcile(docs.map(toDomain), names, accs)
  const byTxId = new Map(reconciled.map((t) => [t.id, t]))
  const touchedMonths = new Set<string>()

  for (const doc of docs) {
    const next = byTxId.get(doc.txId)
    if (!next) continue
    const flowChanged = doc.flow !== next.flow || doc.pairedWith !== next.pairedWith
    if (!flowChanged) continue

    const ann = await ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', doc.txId))
      .unique()
    const txSettings: Settings = {
      ...resolvedBase,
      assignments: ann?.assignment ? { [doc.txId]: ann.assignment } : {},
      plannedLinks: ann?.planned !== undefined ? { [doc.txId]: ann.planned } : {},
      smoothing: {},
    }
    const nextBudgetMonth = budgetMonthOf(doc.date, isReferenceIncome(next, txSettings))
    await ctx.db.patch(doc._id, {
      flow: next.flow,
      pairedWith: next.pairedWith,
      budgetMonth: nextBudgetMonth,
    })
    touchedMonths.add(doc.budgetMonth)
    touchedMonths.add(nextBudgetMonth)
  }

  return touchedMonths
}

/**
 * Recalcule `superseded`, `flow`/`pairedWith`, `budgetMonth` et `monthSummaries` sur tout l'historique.
 * Réservé aux modifications rares de réglages (`ownerNames`, `account.type/number`, `switchToBank`, `restore`).
 */
export async function reconcileAll(
  ctx: MutationCtx,
  userId: Id<'users'>,
  options?: { updateSuperseded?: boolean; updateBudgetMonths?: boolean },
): Promise<void> {
  const [docs, accounts, ownerNames, saved, annotations] = await Promise.all([
    ctx.db
      .query('transactions')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect(),
    loadAccounts(ctx, userId),
    loadOwnerNames(ctx, userId),
    loadStoredSettings(ctx, userId),
    ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect(),
  ])

  const { settings } = buildSettingsFrom(saved, annotations)
  const annByTxId = new Map(annotations.map((a) => [a.txId, a]))
  const touchedMonths = new Set<string>()
  const activeDocs: Doc<'transactions'>[] = []

  for (const doc of docs) {
    const sup = options?.updateSuperseded ? isSuperseded({ id: doc.txId, account: doc.account, bookedOn: doc.bookedOn }, accounts) : doc.superseded
    if (sup !== doc.superseded) {
      await ctx.db.patch(doc._id, { superseded: sup })
      touchedMonths.add(doc.budgetMonth)
    }
    if (!sup) activeDocs.push(sup === doc.superseded ? doc : { ...doc, superseded: false })
  }

  const reconciled = reconcile(activeDocs.map(toDomain), ownerNames, accounts)
  const withMonths = options?.updateBudgetMonths ? withSalaries(reconciled, settings) : reconciled
  const nextById = new Map(withMonths.map((t) => [t.id, t]))

  for (const doc of activeDocs) {
    const next = nextById.get(doc.txId)
    if (!next) continue
    const finalBudgetMonth =
      options?.updateBudgetMonths || doc.flow !== next.flow
        ? budgetMonthOf(doc.date, isReferenceIncome(next, settings))
        : doc.budgetMonth
    const searchText = buildSearchText(doc, annByTxId.get(doc.txId))
    if (
      doc.flow !== next.flow ||
      doc.pairedWith !== next.pairedWith ||
      doc.budgetMonth !== finalBudgetMonth ||
      doc.searchText !== searchText
    ) {
      await ctx.db.patch(doc._id, {
        flow: next.flow,
        pairedWith: next.pairedWith,
        budgetMonth: finalBudgetMonth,
        searchText,
      })
      touchedMonths.add(doc.budgetMonth)
      touchedMonths.add(finalBudgetMonth)
    }
  }

  if (options?.updateBudgetMonths) {
    await recomputeAllSummaries(ctx, userId)
  } else if (touchedMonths.size > 0) {
    await recomputeMonthSummaries(ctx, userId, touchedMonths)
  }
}

/**
 * Recalcule les `budgetMonth` (salaires >= 25) et tous les `monthSummaries`.
 * Utilisé quand une règle, une catégorie ou `referenceIncome` change.
 */
export async function recomputeBudgetMonthsAndSummaries(ctx: MutationCtx, userId: Id<'users'>): Promise<void> {
  const [docs, saved, annotations] = await Promise.all([
    ctx.db
      .query('transactions')
      .withIndex('by_user_month', (q) => q.eq('userId', userId).eq('superseded', false))
      .collect(),
    loadStoredSettings(ctx, userId),
    ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect(),
  ])

  const { settings } = buildSettingsFrom(saved, annotations)
  const updated = withSalaries(docs.map(toDomain), settings)
  const byId = new Map(updated.map((t) => [t.id, t.budgetMonth]))

  for (const doc of docs) {
    const nextMonth = byId.get(doc.txId)
    if (nextMonth && nextMonth !== doc.budgetMonth) {
      await ctx.db.patch(doc._id, { budgetMonth: nextMonth })
    }
  }

  await recomputeAllSummaries(ctx, userId)
}

/**
 * Recalcule `searchText` et `monthSummaries` sur tout l'historique (idempotent).
 * Exécutable une fois en production après enrichissement du catalogue d'enseignes :
 * `pnpm exec convex run --prod flows:refreshDerived`.
 */
export const refreshDerived = internalMutation({
  args: { userId: v.optional(v.id('users')) },
  returns: v.object({ users: v.number(), patched: v.number() }),
  handler: async (ctx, args) => {
    const userIds = args.userId
      ? [args.userId]
      : (await ctx.db.query('users').collect()).map((u) => u._id)
    let patched = 0
    for (const userId of userIds) {
      const [docs, annotations] = await Promise.all([
        ctx.db
          .query('transactions')
          .withIndex('by_user_txId', (q) => q.eq('userId', userId))
          .collect(),
        ctx.db
          .query('annotations')
          .withIndex('by_user_txId', (q) => q.eq('userId', userId))
          .collect(),
      ])
      const annByTxId = new Map(annotations.map((a) => [a.txId, a]))
      for (const doc of docs) {
        const searchText = buildSearchText(doc, annByTxId.get(doc.txId))
        if (doc.searchText !== searchText) {
          await ctx.db.patch(doc._id, { searchText })
          patched++
        }
      }
      await recomputeAllSummaries(ctx, userId)
    }
    return { users: userIds.length, patched }
  },
})
