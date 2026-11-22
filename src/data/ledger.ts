import { useQuery } from 'convex/react'
import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { accountType } from '@/domain/accounts'
import { classificationCandidates } from '@/domain/ai/classify'
import { indexByRef } from '@/domain/ai/refs'
import { computeCoherence, type CoherenceReport } from '@/domain/coherence'
import { todayIso } from '@/domain/pace'
import { searchTransactions } from '@/domain/search'
import { isValidRule, resolveCategory, ruleMatches } from '@/domain/settings'
import type { BalanceSnapshot, Transaction } from '@/domain/types'
import { isDemo } from '@/lib/convex'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { api } from '../../convex/_generated/api'

interface AnnotationItem {
  txId: string
  assignment?: string
  planned?: string
  exceptional?: boolean
  smoothMonths?: number
  aiAccepted?: boolean
  label?: string
  description?: string
}

/**
 * Fusionne les annotations reçues pour un sous-ensemble d'opérations dans les stores locaux
 * (`useSettings`, `useLedger`, `useAi`), avant le paint (`useLayoutEffect`) pour éviter tout flash.
 */
function useSyncAnnotations(txIds: string[], annotations: AnnotationItem[] | undefined): void {
  useLayoutEffect(() => {
    if (isDemo || !annotations) return
    const byTxId = new Map(annotations.map((a) => [a.txId, a]))
    const ids = new Set(txIds)
    for (const a of annotations) ids.add(a.txId)
    if (ids.size === 0) return

    const settings = useSettings.getState()
    let nextAssignments: Record<string, string> | null = null
    let nextPlanned: Record<string, string> | null = null
    let nextSmoothing: Record<string, number> | null = null

    for (const txId of ids) {
      const a = byTxId.get(txId)
      const wantAssign = a?.assignment
      if (settings.assignments[txId] !== wantAssign) {
        nextAssignments ??= { ...settings.assignments }
        if (wantAssign === undefined) delete nextAssignments[txId]
        else nextAssignments[txId] = wantAssign
      }
      const wantPlanned = a?.planned
      if (settings.plannedLinks[txId] !== wantPlanned) {
        nextPlanned ??= { ...settings.plannedLinks }
        if (wantPlanned === undefined) delete nextPlanned[txId]
        else nextPlanned[txId] = wantPlanned
      }
      const wantSmooth = a?.smoothMonths
      if (settings.smoothing[txId] !== wantSmooth) {
        nextSmoothing ??= { ...settings.smoothing }
        if (wantSmooth === undefined) delete nextSmoothing[txId]
        else nextSmoothing[txId] = wantSmooth
      }
    }
    if (nextAssignments || nextPlanned || nextSmoothing) {
      useSettings.setState({
        ...(nextAssignments ? { assignments: nextAssignments } : {}),
        ...(nextPlanned ? { plannedLinks: nextPlanned } : {}),
        ...(nextSmoothing ? { smoothing: nextSmoothing } : {}),
      })
    }

    const ledger = useLedger.getState()
    const excSet = new Set(ledger.exceptionalIds)
    let excChanged = false
    for (const txId of ids) {
      const want = Boolean(byTxId.get(txId)?.exceptional)
      if (excSet.has(txId) !== want) {
        if (want) excSet.add(txId)
        else excSet.delete(txId)
        excChanged = true
      }
    }
    if (excChanged) useLedger.setState({ exceptionalIds: [...excSet] })

    const ai = useAi.getState()
    const accSet = new Set(ai.acceptedIds)
    let accChanged = false
    for (const txId of ids) {
      const want = Boolean(byTxId.get(txId)?.aiAccepted)
      if (accSet.has(txId) !== want) {
        if (want) accSet.add(txId)
        else accSet.delete(txId)
        accChanged = true
      }
    }
    if (accChanged) useAi.setState({ acceptedIds: [...accSet] })
  }, [txIds, annotations])
}

function useDebounced(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    if (isDemo || value.trim() === '') return
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return isDemo || value.trim() === '' ? value : debounced
}

/** Vue mensuelle pour l'Aperçu : opérations actives du mois + lissées/annuelles + exceptionnelles YTD. */
export function useMonthView(
  month: string,
  neighbors?: readonly [string | undefined, string | undefined],
): {
  /** Mois auquel correspondent les opérations renvoyées (reste sur le mois précédent pendant un chargement non préchargé). */
  displayMonth: string
  transactions: Transaction[]
  ytdExceptional: Transaction[]
  loading: boolean
} {
  const remote = useQuery(api.ledger.monthView, isDemo || !month ? 'skip' : { month })
  // Précharge les mois voisins dans le cache WebSocket Convex pour une navigation ← / → instantanée.
  const prevMonth = neighbors?.[0]
  const nextMonth = neighbors?.[1]
  useQuery(api.ledger.monthView, isDemo || !prevMonth || prevMonth === month ? 'skip' : { month: prevMonth })
  useQuery(api.ledger.monthView, isDemo || !nextMonth || nextMonth === month ? 'skip' : { month: nextMonth })

  const [cached, setCached] = useState<{ month: string; remote: NonNullable<typeof remote> } | null>(null)
  if (!isDemo && remote && (cached?.remote !== remote || cached.month !== month)) {
    setCached({ month, remote })
  }

  const demoTxs = useLedger((s) => (isDemo ? s.transactions : EMPTY_TXS))
  const demoExc = useLedger((s) => (isDemo ? s.exceptionalIds : EMPTY_STRS))

  const active = remote ?? cached?.remote
  const activeMonth = remote ? month : (cached?.month ?? month)

  const txIds = useMemo(
    () => (active ? [...active.transactions.map((t) => t.id), ...active.ytdExceptional.map((t) => t.id)] : EMPTY_STRS),
    [active],
  )
  useSyncAnnotations(txIds, active?.annotations)

  return useMemo(() => {
    if (isDemo) {
      const excSet = new Set(demoExc)
      const yearStart = `${month.slice(0, 4)}-01`
      return {
        displayMonth: month,
        transactions: demoTxs,
        ytdExceptional: demoTxs.filter(
          (t) => excSet.has(t.id) && t.budgetMonth >= yearStart && t.budgetMonth <= month,
        ),
        loading: false,
      }
    }
    if (!active) {
      return { displayMonth: month, transactions: EMPTY_TXS, ytdExceptional: EMPTY_TXS, loading: Boolean(month) }
    }
    return {
      displayMonth: activeMonth,
      transactions: active.transactions,
      ytdExceptional: active.ytdExceptional,
      loading: !remote && Boolean(month),
    }
  }, [active, activeMonth, remote, demoTxs, demoExc, month])
}

/** Pagination chronologique par mois pour Opérations. */
export function useTransactionsPage(params: {
  months: string[]
  account?: string
  hideInternal?: boolean
  enabled?: boolean
}): { transactions: Transaction[]; loading: boolean } {
  const { months, account, hideInternal, enabled = true } = params
  const remote = useQuery(
    api.ledger.listByMonths,
    isDemo || !enabled || months.length === 0 ? 'skip' : { months, account, hideInternal },
  )
  const [cached, setCached] = useState<NonNullable<typeof remote> | null>(null)
  if (!isDemo && enabled && remote && cached !== remote) {
    setCached(remote)
  }
  const demoTxs = useLedger((s) => (isDemo ? s.transactions : EMPTY_TXS))
  const active = enabled ? (remote ?? cached) : undefined

  const txIds = useMemo(() => (active ? active.transactions.map((t) => t.id) : EMPTY_STRS), [active])
  useSyncAnnotations(txIds, active?.annotations)

  return useMemo(() => {
    if (isDemo) {
      const monthSet = new Set(months)
      return {
        transactions: demoTxs.filter((t) => {
          if (!monthSet.has(t.budgetMonth)) return false
          if (account && t.account !== account) return false
          if (hideInternal && t.flow === 'internal') return false
          return true
        }),
        loading: false,
      }
    }
    if (!enabled || months.length === 0) return { transactions: EMPTY_TXS, loading: false }
    if (!active) return { transactions: EMPTY_TXS, loading: true }
    return { transactions: active.transactions, loading: !remote }
  }, [active, remote, demoTxs, months, account, hideInternal, enabled])
}

/** Recherche globale (serveur en Convex, mémoire en mode démo), préservant 100 % du DSL. */
export function useSearchTransactions(params: {
  query: string
  account?: string
  categoryId?: string
  hideInternal?: boolean
  onlyOutside?: boolean
  enabled?: boolean
}): { transactions: Transaction[]; total: number; loading: boolean } {
  const { query, account, categoryId, hideInternal, onlyOutside, enabled = true } = params
  const debounced = useDebounced(query, 180)
  const remote = useQuery(
    api.ledger.search,
    isDemo || !enabled ? 'skip' : { query: debounced, account, categoryId, hideInternal, onlyOutside },
  )
  const demoTxs = useLedger((s) => (isDemo ? s.transactions : EMPTY_TXS))
  const demoExc = useLedger((s) => (isDemo ? s.exceptionalIds : EMPTY_STRS))
  const settings = useSettings()

  const txIds = useMemo(() => (remote ? remote.transactions.map((t) => t.id) : EMPTY_STRS), [remote])
  useSyncAnnotations(txIds, remote?.annotations)

  return useMemo(() => {
    if (isDemo) {
      if (!enabled) return { transactions: EMPTY_TXS, total: 0, loading: false }
      let matched = query.trim() ? searchTransactions(demoTxs, settings, query) : demoTxs
      if (account) matched = matched.filter((t) => t.account === account)
      if (hideInternal) matched = matched.filter((t) => t.flow !== 'internal')
      if (categoryId) matched = matched.filter((t) => resolveCategory(t, settings).categoryId === categoryId)
      if (onlyOutside) {
        const excSet = new Set(demoExc)
        matched = matched.filter((t) => excSet.has(t.id) || settings.smoothing[t.id] !== undefined)
      }
      return { transactions: matched, total: matched.length, loading: false }
    }
    if (!enabled) return { transactions: EMPTY_TXS, total: 0, loading: false }
    if (!remote) return { transactions: EMPTY_TXS, total: 0, loading: true }
    return { transactions: remote.transactions, total: remote.total, loading: false }
  }, [remote, demoTxs, demoExc, settings, query, account, categoryId, hideInternal, onlyOutside, enabled])
}

/** Recherche rapide pour la palette ⌘K : compteur total + 6 premiers résultats. */
export function useQuickSearch(
  query: string,
  enabled: boolean,
): { total: number; items: Transaction[]; loading: boolean } {
  const debounced = useDebounced(query, 150)
  const active = enabled && debounced.trim() !== ''
  const remote = useQuery(api.ledger.quickSearch, isDemo || !active ? 'skip' : { query: debounced })
  const demoTxs = useLedger((s) => (isDemo ? s.transactions : EMPTY_TXS))
  const settings = useSettings()

  return useMemo(() => {
    if (!enabled || query.trim() === '') return { total: 0, items: EMPTY_TXS, loading: false }
    if (isDemo) {
      const found = searchTransactions(demoTxs, settings, query)
      return { total: found.length, items: found.slice(0, 6), loading: false }
    }
    if (!remote) return { total: 0, items: EMPTY_TXS, loading: true }
    return { total: remote.total, items: remote.items, loading: false }
  }, [remote, demoTxs, settings, query, enabled])
}

/** Opérations actives des comptes d'épargne et de placement (Épargne & Projection). */
export function useSavingsData(): { transactions: Transaction[]; loading: boolean } {
  const remote = useQuery(api.ledger.savingsTransactions, isDemo ? 'skip' : {})
  const demoTxs = useLedger((s) => (isDemo ? s.transactions : EMPTY_TXS))
  const accounts = useSettings((s) => s.accounts)

  return useMemo(() => {
    if (isDemo) {
      return {
        transactions: demoTxs.filter((t) => {
          const type = accountType(t, accounts)
          return type === 'savings' || type === 'investment'
        }),
        loading: false,
      }
    }
    if (!remote) return { transactions: EMPTY_TXS, loading: true }
    return { transactions: remote, loading: false }
  }, [remote, demoTxs, accounts])
}

/** Lecture unitaire d'une opération pour `TransactionSheet`. */
export function useTransactionDetail(txId: string | null): { transaction: Transaction | null; loading: boolean } {
  const remote = useQuery(api.ledger.byId, isDemo || !txId ? 'skip' : { txId })
  const demoTx = useLedger((s) => (isDemo && txId ? (s.transactions.find((t) => t.id === txId) ?? null) : null))

  const txIds = useMemo(() => (txId && remote ? [txId] : EMPTY_STRS), [txId, remote])
  const anns = useMemo(
    () => (remote ? (remote.annotation ? [remote.annotation] : EMPTY_ANNS) : undefined),
    [remote],
  )
  useSyncAnnotations(txIds, anns)

  if (isDemo) return { transaction: demoTx, loading: false }
  if (!txId) return { transaction: null, loading: false }
  if (remote === undefined) return { transaction: null, loading: true }
  return { transaction: remote?.transaction ?? null, loading: false }
}

/** Résolution d'opérations par leurs références courtes (blocs du copilote). */
export function useTransactionsByRefs(refs: string[]): { transactions: Transaction[]; loading: boolean } {
  const key = refs.join(',')
  const stableRefs = useMemo(() => refs, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const remote = useQuery(api.ledger.byRefs, isDemo || stableRefs.length === 0 ? 'skip' : { refs: stableRefs })
  const demoTxs = useLedger((s) => (isDemo ? s.transactions : EMPTY_TXS))

  const txIds = useMemo(() => (remote ? remote.transactions.map((t) => t.id) : EMPTY_STRS), [remote])
  useSyncAnnotations(txIds, remote?.annotations)

  return useMemo(() => {
    if (stableRefs.length === 0) return { transactions: EMPTY_TXS, loading: false }
    if (isDemo) {
      const byRef = indexByRef(demoTxs)
      return { transactions: stableRefs.flatMap((r) => byRef.get(r) ?? []), loading: false }
    }
    if (!remote) return { transactions: EMPTY_TXS, loading: true }
    return { transactions: remote.transactions, loading: false }
  }, [remote, demoTxs, stableRefs])
}

/** Opérations à classer (tous mois ou un mois cible). */
export function useUnclassified(
  month?: string,
  enabled = true,
): { transactions: Transaction[]; loading: boolean } {
  const remote = useQuery(
    api.ledger.unclassified,
    isDemo || !enabled ? 'skip' : month ? { month } : {},
  )
  const demoTxs = useLedger((s) => (isDemo ? s.transactions : EMPTY_TXS))
  const settings = useSettings()

  const txIds = useMemo(() => (remote ? remote.transactions.map((t) => t.id) : EMPTY_STRS), [remote])
  useSyncAnnotations(txIds, remote?.annotations)

  return useMemo(() => {
    if (!enabled) return { transactions: EMPTY_TXS, loading: false }
    if (isDemo) {
      return { transactions: classificationCandidates(demoTxs, month, settings), loading: false }
    }
    if (!remote) return { transactions: EMPTY_TXS, loading: true }
    return { transactions: remote.transactions, loading: false }
  }, [remote, demoTxs, settings, month, enabled])
}

/** Aperçu des opérations concernées par un brouillon de règle (serveur en Convex, mémoire en démo). */
export interface RulePreviewDraft {
  contains?: string
  merchant?: string
  amount?: number
  account?: string
  mcc?: string[]
}

export function useRulePreview(
  draft: RulePreviewDraft,
  enabled = true,
  limit = 5,
): { total: number; sample: Transaction[]; loading: boolean } {
  const normalizedDraft = useMemo<RulePreviewDraft>(
    () => ({
      contains: draft.contains?.trim() || undefined,
      merchant: draft.merchant?.trim() || undefined,
      amount: draft.amount,
      account: draft.account,
      mcc: draft.mcc && draft.mcc.length > 0 ? draft.mcc : undefined,
    }),
    [draft.contains, draft.merchant, draft.amount, draft.account, draft.mcc],
  )
  const valid = isValidRule({ categoryId: '', ...normalizedDraft })
  const key = enabled && valid ? JSON.stringify(normalizedDraft) : ''
  const debouncedKey = useDebounced(key, 200)
  const queryArgs = useMemo(() => {
    if (isDemo || !debouncedKey) return 'skip' as const
    const parsed = JSON.parse(debouncedKey) as RulePreviewDraft
    return limit === 5 ? parsed : { ...parsed, limit }
  }, [debouncedKey, limit])

  const remote = useQuery(api.ledger.previewRule, queryArgs)
  const demoTxs = useLedger((s) => (isDemo ? s.transactions : EMPTY_TXS))

  return useMemo(() => {
    if (!enabled || !valid) return { total: 0, sample: EMPTY_TXS, loading: false }
    if (isDemo) {
      const rule = { categoryId: '', ...normalizedDraft }
      const matched = demoTxs
        .filter((t) => ruleMatches(t, rule))
        .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
      return { total: matched.length, sample: matched.slice(0, limit), loading: false }
    }
    const loading = key !== debouncedKey || remote === undefined
    if (!remote) return { total: 0, sample: EMPTY_TXS, loading: true }
    return { total: remote.total, sample: remote.sample, loading }
  }, [enabled, valid, normalizedDraft, demoTxs, limit, key, debouncedKey, remote])
}

/** Rapport de cohérence comptable (serveur en Convex, mémoire en mode démo). */
export function useCoherence(): { report: CoherenceReport | null; loading: boolean } {
  const remote = useQuery(api.ledger.coherence, isDemo ? 'skip' : {})
  const demoTxs = useLedger((s) => (isDemo ? s.transactions : EMPTY_TXS))
  const demoSnapshots = useLedger((s) => (isDemo ? s.balanceSnapshots : EMPTY_SNAPSHOTS))
  const demoImports = useLedger((s) => (isDemo ? s.imports : EMPTY_IMPORTS))
  const demoExc = useLedger((s) => (isDemo ? s.exceptionalIds : EMPTY_STRS))
  const settings = useSettings()

  return useMemo(() => {
    if (isDemo) {
      return {
        report: computeCoherence({
          transactions: demoTxs,
          accounts: settings.accounts ?? [],
          snapshots: demoSnapshots,
          imports: demoImports,
          settings,
          exceptionalIds: new Set(demoExc),
          today: todayIso(),
        }),
        loading: false,
      }
    }
    if (!remote) return { report: null, loading: true }
    return { report: remote, loading: false }
  }, [remote, demoTxs, demoSnapshots, demoImports, demoExc, settings])
}

const EMPTY_TXS: Transaction[] = []
const EMPTY_STRS: string[] = []
const EMPTY_ANNS: AnnotationItem[] = []
const EMPTY_SNAPSHOTS: BalanceSnapshot[] = []
const EMPTY_IMPORTS: { accounts: string[] }[] = []
