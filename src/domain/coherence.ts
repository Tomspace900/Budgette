import { type Account, accountOf } from './accounts'
import { isInternalBankType } from './banks'
import { computeBase } from './budget'
import { shiftMonth } from './budgetMonth'
import { shownLabel } from './labels'
import { natureOf, resolveCategory, type Settings } from './settings'
import type { AccountId, BalanceCheck, BalanceSnapshot, Transaction } from './types'

export interface CoherenceGap {
  from: string
  to: string
  /** Variation de solde entre les deux snapshots (`B1 - B0`). */
  expectedDelta: number
  /** Somme des opérations comptabilisées sur `(from, to]`. */
  actualDelta: number
  /** `expectedDelta - actualDelta` (non nul en cas d'écart). */
  discrepancy: number
}

export interface AccountCoherence {
  account: AccountId
  name: string
  status: 'ok' | 'mismatch' | 'unverified'
  from?: string
  to?: string
  snapshotCount: number
  checkedIntervals: number
  totalDiscrepancy: number
  gaps: CoherenceGap[]
  /** Jours signalés par `balanceCheck.mismatches` à l'import CSV. */
  importMismatches: string[]
}

export interface OrphanTransfer {
  txId: string
  account: AccountId
  date: string
  amount: number
  label: string
  /** Vrai si la date dépasse le dernier mouvement connu d'un autre compte déclaré. */
  staleOtherAccount: boolean
}

export interface BalanceBridge {
  from: string
  to: string
  months: string[]
  /** Variation des soldes des comptes courants et livrets sur `(from, to]`. */
  cashDelta: number
  /** Achats nets sur les comptes de placement sur `(from, to]`, frais compris. */
  netInvestment: number
  /** Écart de coupure (salaires ≥ 25, achats carte `date ≠ bookedOn`, opérations hors fenêtre). */
  cutoffDelta: number
  /** Écart de lissage (parts comptées dans les mois − cash décaissé des dépenses lissées/annuelles). */
  smoothingDelta: number
  /** Écart résiduel : `realSavings - (cashDelta + netInvestment + cutoffDelta + smoothingDelta)`. */
  residual: number
  /** Somme de l'épargne réelle sur `months`. */
  realSavings: number
}

export interface CoherenceReport {
  accounts: AccountCoherence[]
  orphans: OrphanTransfer[]
  bridge: BalanceBridge | null
  hasIssues: boolean
  issueCount: number
}

export interface CoherenceImport {
  accounts: readonly AccountId[]
  balanceCheck?: BalanceCheck
}

export interface CoherenceInput {
  transactions: readonly Transaction[]
  accounts: readonly Account[]
  snapshots: readonly BalanceSnapshot[]
  imports: readonly CoherenceImport[]
  settings: Settings
  exceptionalIds: ReadonlySet<string>
  today: string
}

/** Un snapshot est clôturé s'il vient d'un CSV, porte `CLBD`, ou précède aujourd'hui. */
export function isClosedSnapshot(snapshot: BalanceSnapshot, today: string): boolean {
  return snapshot.source === 'csv' || snapshot.balanceType === 'CLBD' || snapshot.asOf < today
}

function shiftDays(date: string, delta: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

function daysBetween(a: string, b: string): number {
  return (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000
}

/** Déduplique les snapshots clôturés d'un compte par date et les trie par date croissante. */
function closedSnapshotsByAccount(
  snapshots: readonly BalanceSnapshot[],
  today: string,
): Map<AccountId, BalanceSnapshot[]> {
  const byAcc = new Map<AccountId, Map<string, BalanceSnapshot>>()
  for (const s of snapshots) {
    if (!isClosedSnapshot(s, today)) continue
    let byDate = byAcc.get(s.account)
    if (!byDate) {
      byDate = new Map()
      byAcc.set(s.account, byDate)
    }
    byDate.set(s.asOf, s)
  }
  const result = new Map<AccountId, BalanceSnapshot[]>()
  for (const [acc, byDate] of byAcc) {
    result.set(
      acc,
      [...byDate.values()].sort((a, b) => a.asOf.localeCompare(b.asOf)),
    )
  }
  return result
}

/** Paires internes propres à une banque (ex. Trade Republic espèces ↔ PEA). */
function matchedInternalBankTypeIds(
  transactions: readonly Transaction[],
  accounts: readonly Account[],
): Set<string> {
  const candidates = transactions.filter((t) =>
    isInternalBankType(accountOf(t.account, accounts).bank, t.bankType),
  )
  const matched = new Set<string>()
  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i]
    if (matched.has(a.id)) continue
    const bankA = accountOf(a.account, accounts).bank
    for (let j = i + 1; j < candidates.length; j++) {
      const b = candidates[j]
      if (matched.has(b.id)) continue
      if (
        accountOf(b.account, accounts).bank === bankA &&
        b.account !== a.account &&
        b.amount === -a.amount &&
        Math.abs(daysBetween(a.date, b.date)) <= 3
      ) {
        matched.add(a.id)
        matched.add(b.id)
        break
      }
    }
  }
  return matched
}

function computeBridge(
  transactions: readonly Transaction[],
  accounts: readonly Account[],
  closedByAcc: Map<AccountId, BalanceSnapshot[]>,
  txByAcc: Map<AccountId, Transaction[]>,
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
): BalanceBridge | null {
  const cashAccounts = accounts.filter(
    (a) =>
      (a.type === 'current' || a.type === 'savings') &&
      ((txByAcc.get(a.id)?.length ?? 0) > 0 || (closedByAcc.get(a.id)?.length ?? 0) > 0),
  )
  if (cashAccounts.length === 0) return null

  let from = ''
  let to = ''
  for (const acc of cashAccounts) {
    const snaps = closedByAcc.get(acc.id) ?? []
    if (snaps.length < 2) return null
    const first = snaps[0].asOf
    const last = snaps[snaps.length - 1].asOf
    if (!from || first > from) from = first
    if (!to || last < to) to = last
  }
  if (!from || !to || from >= to) return null

  let cashDelta = 0
  for (const acc of cashAccounts) {
    const snaps = closedByAcc.get(acc.id)!
    const accTxs = txByAcc.get(acc.id) ?? []

    // Solde en fin de journée `from` : dernier snapshot <= from + opérations sur (s0, from].
    let s0 = snaps[0]
    for (const s of snaps) {
      if (s.asOf <= from) s0 = s
      else break
    }
    let balFrom = s0.amount
    for (const t of accTxs) {
      if (t.bookedOn > s0.asOf && t.bookedOn <= from) balFrom += t.amount
    }

    // Solde en fin de journée `to` : premier snapshot >= to - opérations sur (to, s1].
    let s1 = snaps[snaps.length - 1]
    for (const s of snaps) {
      if (s.asOf >= to) {
        s1 = s
        break
      }
    }
    let balTo = s1.amount
    for (const t of accTxs) {
      if (t.bookedOn > to && t.bookedOn <= s1.asOf) balTo -= t.amount
    }

    cashDelta += balTo - balFrom
  }

  const invIds = new Set(accounts.filter((a) => a.type === 'investment').map((a) => a.id))
  const cashIds = new Set(cashAccounts.map((a) => a.id))

  let netInvestment = 0
  let windowIncomeExpense = 0
  for (const t of transactions) {
    if (t.bookedOn <= from || t.bookedOn > to) continue
    const nature = natureOf(resolveCategory(t, settings).categoryId, settings)
    if (invIds.has(t.account) && nature === 'savings') {
      netInvestment += -t.amount - (t.fee ?? 0)
    } else if (cashIds.has(t.account) && (nature === 'income' || nature === 'expense')) {
      windowIncomeExpense += t.amount
    }
  }

  const startMonth = shiftDays(from, 1).slice(0, 7)
  const endMonth = to.slice(0, 7)
  const months: string[] = []
  for (let m = startMonth; m <= endMonth; m = shiftMonth(m, 1)) {
    months.push(m)
  }
  const monthSet = new Set(months)

  const txArray = transactions as Transaction[]
  let realSavings = 0
  for (const m of months) {
    realSavings += computeBase(txArray, m, settings, exceptionalIds).realSavings.net
  }

  let monthsUnsmoothed = 0
  for (const t of transactions) {
    if (!monthSet.has(t.budgetMonth)) continue
    const nature = natureOf(resolveCategory(t, settings).categoryId, settings)
    if (nature === 'income' || nature === 'expense') {
      monthsUnsmoothed += t.amount
    }
  }

  const smoothingDelta = realSavings - monthsUnsmoothed
  const cutoffDelta = monthsUnsmoothed - windowIncomeExpense
  const residual = realSavings - (cashDelta + netInvestment + cutoffDelta + smoothingDelta)

  return {
    from,
    to,
    months,
    cashDelta,
    netInvestment,
    cutoffDelta,
    smoothingDelta,
    residual,
    realSavings,
  }
}

/**
 * Contrôle de cohérence comptable à trois niveaux :
 * 1. Intégrité compte par compte entre snapshots clôturés ;
 * 2. Virements internes orphelins (distinguant les comptes en retard des anomalies réelles) ;
 * 3. Pont comptable `Variation des soldes ↔ Épargne réelle` sur la période commune.
 */
export function computeCoherence(input: CoherenceInput): CoherenceReport {
  const { transactions, accounts, snapshots, imports, settings, exceptionalIds, today } = input

  const txByAcc = new Map<AccountId, Transaction[]>()
  const maxDateByAcc = new Map<AccountId, string>()
  for (const t of transactions) {
    let list = txByAcc.get(t.account)
    if (!list) {
      list = []
      txByAcc.set(t.account, list)
    }
    list.push(t)
    const curMax = maxDateByAcc.get(t.account)
    if (!curMax || t.date > curMax) maxDateByAcc.set(t.account, t.date)
  }

  const closedByAcc = closedSnapshotsByAccount(snapshots, today)

  const importMismatchesByAcc = new Map<AccountId, Set<string>>()
  let unattributedImportMismatches = 0
  const declaredIds = new Set(accounts.map((a) => a.id))
  for (const imp of imports) {
    const mismatches = imp.balanceCheck?.mismatches ?? []
    if (mismatches.length === 0) continue
    let attached = false
    for (const accId of imp.accounts) {
      if (!declaredIds.has(accId)) continue
      attached = true
      let set = importMismatchesByAcc.get(accId)
      if (!set) {
        set = new Set()
        importMismatchesByAcc.set(accId, set)
      }
      for (const d of mismatches) set.add(d)
    }
    if (!attached) unattributedImportMismatches += mismatches.length
  }

  // Niveau 1 : intégrité compte par compte.
  const accountReports: AccountCoherence[] = accounts.map((acc) => {
    const closed = closedByAcc.get(acc.id) ?? []
    const accTxs = txByAcc.get(acc.id) ?? []
    const gaps: CoherenceGap[] = []
    for (let i = 1; i < closed.length; i++) {
      const s0 = closed[i - 1]
      const s1 = closed[i]
      let actualDelta = 0
      for (const t of accTxs) {
        if (t.bookedOn > s0.asOf && t.bookedOn <= s1.asOf) actualDelta += t.amount
      }
      const expectedDelta = s1.amount - s0.amount
      const discrepancy = expectedDelta - actualDelta
      if (discrepancy !== 0) {
        gaps.push({ from: s0.asOf, to: s1.asOf, expectedDelta, actualDelta, discrepancy })
      }
    }
    const importMismatches = [...(importMismatchesByAcc.get(acc.id) ?? [])].sort()
    const checkedIntervals = Math.max(0, closed.length - 1)
    const status: AccountCoherence['status'] =
      gaps.length > 0 || importMismatches.length > 0
        ? 'mismatch'
        : closed.length >= 2
          ? 'ok'
          : 'unverified'
    return {
      account: acc.id,
      name: acc.name,
      status,
      ...(closed.length > 0 ? { from: closed[0].asOf, to: closed[closed.length - 1].asOf } : {}),
      snapshotCount: closed.length,
      checkedIntervals,
      totalDiscrepancy: gaps.reduce((s, g) => s + g.discrepancy, 0),
      gaps,
      importMismatches,
    }
  })

  // Niveau 2 : virements internes orphelins.
  const trInternalMatched = matchedInternalBankTypeIds(transactions, accounts)
  const orphans: OrphanTransfer[] = []
  for (const t of transactions) {
    if (t.flow !== 'internal' || t.pairedWith !== undefined) continue
    if (trInternalMatched.has(t.id)) continue
    const staleOtherAccount = accounts.some((other) => {
      if (other.id === t.account) return false
      const maxDate = maxDateByAcc.get(other.id)
      return maxDate !== undefined && t.date > maxDate
    })
    orphans.push({
      txId: t.id,
      account: t.account,
      date: t.date,
      amount: t.amount,
      label: shownLabel(t),
      staleOtherAccount,
    })
  }
  orphans.sort((a, b) => b.date.localeCompare(a.date) || a.txId.localeCompare(b.txId))

  // Niveau 3 : pont comptable Variation des soldes ↔ Épargne réelle.
  const bridge = computeBridge(transactions, accounts, closedByAcc, txByAcc, settings, exceptionalIds)

  const accountIssueCount = accountReports.filter((a) => a.status === 'mismatch').length
  const realOrphanCount = orphans.filter((o) => !o.staleOtherAccount).length
  const issueCount = accountIssueCount + realOrphanCount + (unattributedImportMismatches > 0 ? 1 : 0)

  return {
    accounts: accountReports,
    orphans,
    bridge,
    hasIssues: issueCount > 0,
    issueCount,
  }
}
