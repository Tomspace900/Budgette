import type { MonthBudget } from '@/domain/budget'
import { monthlyShare, plannedIn, type Settings, targetsFor } from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import type { MonthSummary } from '@/store/ledger'
import type { BalanceSlice } from './BalanceRing'
import type { SavingsAllocation } from './SavingsDestination'

/**
 * Construit les tranches de l'Anneau d'Équilibre (Fixes · Vie courante · Épargne / Exc.)
 * ainsi que leur moyenne en pourcentage sur les 6 mois précédents.
 */
export function buildBalanceData(
  b: MonthBudget,
  monthSummaries: MonthSummary[],
  settings: Pick<Settings, 'planned' | 'targetHistory'>,
  displayMonth: string,
): {
  slices: BalanceSlice[]
  centerValue: string
  centerLabel: string
  centerColor: string
} {
  const envelopeIds = new Set(b.envelope.parts.map((p) => p.id))
  const plannedLines = b.lines.filter((l) => l.group === 'expense' && !envelopeIds.has(l.id))
  const fixes = Math.max(
    0,
    plannedLines.reduce((s, l) => s + l.actual, 0),
  )
  const fixesTxs = plannedLines.flatMap((l) => l.transactions)

  const life = Math.max(0, b.envelope.spent)
  const lifeTxs = b.envelope.transactions

  const exc = Math.max(0, 0 - b.exceptional.total)
  const excTxs = b.exceptional.transactions

  const income = b.realSavings.expectedIncome + b.realSavings.otherIncome.total
  const net = b.realSavings.net

  // Moyennes 6 mois précédents (uniquement les mois avec revenus > 0)
  const prev = monthSummaries
    .filter((s) => s.month < displayMonth && s.expectedIncome + s.otherIncomeTotal > 0)
    .slice(-6)

  let avgFixesPct: number | null = null
  let avgLifePct: number | null = null
  let avgSavePct: number | null = null
  let avgExcPct: number | null = null

  if (prev.length > 0) {
    let sumFixes = 0
    let sumLife = 0
    let sumSave = 0
    let sumExc = 0
    for (const s of prev) {
      const inc = s.expectedIncome + s.otherIncomeTotal
      const targets = targetsFor(settings, s.month)
      const plannedTarget = plannedIn(settings, targets).reduce((acc, p) => acc + monthlyShare(p, targets), 0)
      const estFixes = Math.min(Math.max(0, s.spent), Math.max(0, plannedTarget))
      const estLife = Math.max(0, s.spent - estFixes)
      const sExc = Math.max(0, 0 - s.exceptionalTotal)
      sumFixes += estFixes / inc
      sumLife += estLife / inc
      sumSave += s.realSavingsNet / inc
      sumExc += sExc / inc
    }
    avgFixesPct = Math.round((sumFixes / prev.length) * 100)
    avgLifePct = Math.round((sumLife / prev.length) * 100)
    avgSavePct = Math.round((sumSave / prev.length) * 100)
    avgExcPct = Math.round((sumExc / prev.length) * 100)
  }

  const pctOf = (value: number, base: number) => (base > 0 ? Math.round((value / base) * 100) : 0)

  if (net >= 0) {
    const base = income > 0 ? income : Math.max(fixes + life + exc + net, 1)
    const slices: BalanceSlice[] = [
      {
        key: 'fixes',
        label: 'Fixes',
        amount: fixes,
        pct: pctOf(fixes, base),
        avgPct: avgFixesPct,
        color: 'var(--cat-blue)',
        transactions: fixesTxs,
      },
      {
        key: 'life',
        label: 'Vie courante',
        amount: life,
        pct: pctOf(life, base),
        avgPct: avgLifePct,
        color: 'var(--cat-orange)',
        transactions: lifeTxs,
      },
      {
        key: 'savings',
        label: 'Épargne',
        amount: net,
        pct: pctOf(net, base),
        avgPct: avgSavePct,
        color: 'var(--gain)',
        transactions: [],
      },
    ]
    if (exc > 0) {
      slices.splice(2, 0, {
        key: 'exc',
        label: 'Exceptionnel',
        amount: exc,
        pct: pctOf(exc, base),
        avgPct: avgExcPct,
        color: 'var(--warn)',
        transactions: excTxs,
      })
    }
    return {
      slices,
      centerValue: `${pctOf(net, base)} %`,
      centerLabel: 'épargné',
      centerColor: 'var(--gain)',
    }
  }

  // Mois négatif : on répartit les dépenses sans barre inversée, centre ambre calme
  const totalSpent = Math.max(fixes + life + exc, 1)
  const spentPctOfIncome = income > 0 ? Math.round((totalSpent / income) * 100) : 100
  const slices: BalanceSlice[] = [
    {
      key: 'fixes',
      label: 'Fixes',
      amount: fixes,
      pct: pctOf(fixes, income > 0 ? income : totalSpent),
      avgPct: avgFixesPct,
      color: 'var(--cat-blue)',
      transactions: fixesTxs,
    },
    {
      key: 'life',
      label: 'Vie courante',
      amount: life,
      pct: pctOf(life, income > 0 ? income : totalSpent),
      avgPct: avgLifePct,
      color: 'var(--cat-orange)',
      transactions: lifeTxs,
    },
  ]
  if (exc > 0) {
    slices.push({
      key: 'exc',
      label: 'Exceptionnel',
      amount: exc,
      pct: pctOf(exc, income > 0 ? income : totalSpent),
      avgPct: avgExcPct,
      color: 'var(--warn)',
      transactions: excTxs,
    })
  }
  return {
    slices,
    centerValue: `${spentPctOfIncome} %`,
    centerLabel: 'des revenus',
    centerColor: 'var(--warn)',
  }
}

/**
 * Agrège la destination de l'épargne réelle à partir des lignes d'objectifs (investissement vs livrets).
 */
export function buildSavingsAllocation(
  b: MonthBudget,
  settings: Pick<Settings, 'savingsGoals'>,
): SavingsAllocation {
  const goalTypeById = new Map((settings.savingsGoals ?? []).map((g) => [g.id, g.type]))
  let invested = 0
  const investedTxs: Transaction[] = []
  let livrets = 0
  const livretsTxs: Transaction[] = []

  for (const line of b.lines) {
    if (line.group !== 'savings') continue
    const type = goalTypeById.get(line.id) ?? 'savings'
    if (type === 'investment') {
      invested += line.actual
      investedTxs.push(...line.transactions)
    } else {
      livrets += line.actual
      livretsTxs.push(...line.transactions)
    }
  }

  return {
    net: b.realSavings.net,
    invested,
    investedTxs,
    livrets,
    livretsTxs,
  }
}

export interface HeatmapDay {
  day: number
  iso: string
  /** Montant dépensé ce jour-là (positif, en centimes). */
  spent: number
  transactions: Transaction[]
  isFuture: boolean
}

/**
 * Construit les jours d'un mois civil (`YYYY-MM`) pour le calendrier thermique des dépenses.
 * Seules les opérations datées dans ce mois sont agrégées par jour.
 */
export function buildHeatmapDays(
  month: string,
  transactions: Transaction[],
  today: string,
): { offset: number; days: HeatmapDay[] } {
  const [yearStr, monthStr] = month.split('-')
  const year = Number(yearStr)
  const monthIdx = Number(monthStr) - 1
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate()
  // Lundi = 0 ... Dimanche = 6
  const jsDay = new Date(year, monthIdx, 1).getDay()
  const offset = (jsDay + 6) % 7

  const byDay = new Map<number, Transaction[]>()
  for (const t of transactions) {
    if (t.date.slice(0, 7) !== month) continue
    const d = Number(t.date.slice(8, 10))
    if (d < 1 || d > daysInMonth) continue
    const list = byDay.get(d)
    if (list) list.push(t)
    else byDay.set(d, [t])
  }

  const days: HeatmapDay[] = []
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${month}-${String(d).padStart(2, '0')}`
    const txs = byDay.get(d) ?? []
    // Dépense nette positive du jour (remboursements déduits, bornée à 0)
    const spent = Math.max(0, 0 - txs.reduce((s, t) => s + t.amount, 0))
    days.push({
      day: d,
      iso,
      spent,
      transactions: txs,
      isFuture: iso > today,
    })
  }

  return { offset, days }
}
