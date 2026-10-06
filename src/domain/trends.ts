import { chargeOf, computeBase } from './budget'
import type { Settings } from './settings'
import { type Account, accountType } from './accounts'
import type { AccountId, Transaction } from './types'

export interface MonthSpending {
  month: string
  /**
   * Dépenses du mois comptées comme dans la marge (positif) : budget quotidien et dépenses prévues
   * au réel, lissées pour leur part (paiements des annuelles compris), une annuelle qu'aucun
   * paiement ne couvre à sa part prévue ; hors exceptionnelles.
   */
  spent: number
  /** Budget de dépenses : dépenses prévues (annuelles à 1/12) plus budget quotidien. */
  budget: number
}

/**
 * Dépenses mois par mois, tous comptes, face au budget de dépenses : comptées comme dans la
 * marge, un mois au-dessus de la ligne a entamé la marge.
 */
export function monthlySpending(
  transactions: Transaction[],
  months: string[],
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
): MonthSpending[] {
  return months.map((month) => {
    const expenses = computeBase(transactions, month, settings, exceptionalIds).lines.filter((l) => l.group === 'expense')
    const spent = expenses.reduce((s, l) => s + chargeOf(l), 0)
    const budget = expenses.reduce((s, l) => s + l.target, 0)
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
    for (const c of computeBase(transactions, m, settings, exceptionalIds).categories) {
      totals.set(c.id, (totals.get(c.id) ?? 0) + c.actual - (c.exceptional ?? 0))
    }
  }
  return new Map([...totals].map(([id, total]) => [id, Math.round(total / previous.length)]))
}

export interface SavingsPoint {
  /** Mois civil (YYYY-MM). */
  month: string
  /** Solde des livrets en fin de mois, ou null sans solde connu. */
  livret: number | null
  /** Montant net investi sur les placements en fin de mois, versements antérieurs aux relevés compris. */
  pea: number
}

/**
 * Épargne réelle mois par mois, d'après les relevés. Le solde de chaque livret est reconstitué à
 * rebours depuis son dernier solde connu ; les placements sont comptés à leurs versements nets,
 * pas à leur valeur de marché, que les relevés ne donnent pas.
 */
export function savingsHistory(
  transactions: Transaction[],
  closingBalances: Record<AccountId, { amount: number; asOf: string }>,
  /** Versé sur le PEA avant le premier relevé. */
  peaOpening = 0,
  accounts: Account[] = [],
): SavingsPoint[] {
  const type = (t: Transaction) => accountType(t, accounts)
  const savings = transactions.filter((t) => type(t) === 'savings' || (type(t) === 'investment' && t.kind === 'trade'))
  if (savings.length === 0) return []
  const monthOf = (t: Transaction) => t.date.slice(0, 7)
  const months = monthRange(
    savings.reduce((min, t) => (monthOf(t) < min ? monthOf(t) : min), monthOf(savings[0])),
    savings.reduce((max, t) => (monthOf(t) > max ? monthOf(t) : max), monthOf(savings[0])),
  )
  const livrets = [...new Set(savings.filter((t) => type(t) === 'savings').map((t) => t.account))].flatMap((id) => {
    const closing = closingBalances[id]
    return closing ? [{ closing, list: savings.filter((t) => t.account === id) }] : []
  })
  const trades = savings.filter((t) => type(t) === 'investment')

  return months.map((month) => {
    // Un mois postérieur au dernier solde connu d'un livret n'a pas de solde.
    const known = livrets.filter(({ closing }) => month <= closing.asOf.slice(0, 7))
    return {
      month,
      livret:
        known.length === 0
          ? null
          : known.reduce(
              (total, { closing, list }) =>
                total +
                closing.amount -
                list.filter((t) => monthOf(t) > month && t.date <= closing.asOf).reduce((s, t) => s + t.amount, 0),
              0,
            ),
      pea: trades.filter((t) => monthOf(t) <= month).reduce((s, t) => s - t.amount - (t.fee ?? 0), peaOpening),
    }
  })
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
