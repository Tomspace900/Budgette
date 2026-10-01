import { computeMonth } from './budget'
import type { Settings } from './settings'
import type { AccountId, Transaction } from './types'

export interface MonthSpending {
  month: string
  /** Dépenses nettes du mois, toutes catégories, hors dépenses exceptionnelles (positif). */
  spent: number
  /** Budget de dépenses : dépenses prévues plus courses et sorties. */
  budget: number
}

/**
 * Dépenses mois par mois, pour comparer les mois entre eux. Les dépenses imprévues y comptent
 * mais n'ont pas de budget : un mois au-dessus de la ligne a entamé la marge.
 */
export function monthlySpending(
  transactions: Transaction[],
  months: string[],
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
): MonthSpending[] {
  return months.map((month) => {
    const b = computeMonth(transactions, month, settings, exceptionalIds)
    const spent = b.categories.reduce((s, c) => s + c.actual - (c.exceptional ?? 0), 0)
    const budget = b.lines.filter((l) => l.group === 'expense').reduce((s, l) => s + l.target, 0)
    return { month, spent, budget }
  })
}

/**
 * Dépense moyenne par catégorie sur les `count` mois de relevés qui précèdent `month`, hors
 * exceptionnelles. Une catégorie absente d'un de ces mois y compte pour zéro.
 */
export function categoryAverages(
  transactions: Transaction[],
  month: string,
  months: string[],
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
  count = 3,
): Map<string, number> {
  const previous = months.filter((m) => m < month).slice(-count)
  const totals = new Map<string, number>()
  for (const m of previous) {
    for (const c of computeMonth(transactions, m, settings, exceptionalIds).categories) {
      totals.set(c.id, (totals.get(c.id) ?? 0) + c.actual - (c.exceptional ?? 0))
    }
  }
  return new Map([...totals].map(([id, total]) => [id, Math.round(total / previous.length)]))
}

export interface SavingsPoint {
  /** Mois civil (YYYY-MM). */
  month: string
  /** Solde du Livret A en fin de mois, ou null sans solde connu. */
  livret: number | null
  /** Montant net investi sur le PEA en fin de mois, versements antérieurs aux relevés compris. */
  pea: number
}

/**
 * Épargne réelle mois par mois, d'après les relevés. Le solde du Livret A est reconstitué à
 * rebours depuis le dernier solde connu ; le PEA est compté à ses versements nets, pas à sa
 * valeur de marché, que les relevés ne donnent pas.
 */
export function savingsHistory(
  transactions: Transaction[],
  closingBalances: Partial<Record<AccountId, { amount: number; asOf: string }>>,
  /** Versé sur le PEA avant le premier relevé. */
  peaOpening = 0,
): SavingsPoint[] {
  const savings = transactions.filter((t) => t.account === 'livretA' || (t.account === 'pea' && t.kind === 'trade'))
  if (savings.length === 0) return []
  const monthOf = (t: Transaction) => t.date.slice(0, 7)
  const months = monthRange(
    savings.reduce((min, t) => (monthOf(t) < min ? monthOf(t) : min), monthOf(savings[0])),
    savings.reduce((max, t) => (monthOf(t) > max ? monthOf(t) : max), monthOf(savings[0])),
  )
  const closing = closingBalances.livretA
  const livret = savings.filter((t) => t.account === 'livretA')
  const trades = savings.filter((t) => t.account === 'pea')

  return months.map((month) => ({
    month,
    livret:
      closing && month <= closing.asOf.slice(0, 7)
        ? closing.amount -
          livret
            .filter((t) => monthOf(t) > month && t.date <= closing.asOf)
            .reduce((s, t) => s + t.amount, 0)
        : null,
    pea: trades.filter((t) => monthOf(t) <= month).reduce((s, t) => s - t.amount - (t.fee ?? 0), peaOpening),
  }))
}

/** Tous les mois de `from` à `to` inclus. */
function monthRange(from: string, to: string): string[] {
  const months: string[] = []
  let [y, m] = from.split('-').map(Number)
  for (;;) {
    const month = `${y}-${String(m).padStart(2, '0')}`
    months.push(month)
    if (month >= to) return months
    if (m === 12) {
      y += 1
      m = 1
    } else {
      m += 1
    }
  }
}
