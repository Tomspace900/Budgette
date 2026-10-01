import { budgetMonthOf } from './budgetMonth'
import { merchantKey } from './settings'
import type { Transaction } from './types'

/**
 * La banque ne reconnaît pas toujours le salaire : un mois, la paie arrive sans sa catégorie
 * « Salaire fixe ». Un virement reçu du même payeur qu'un salaire reconnu, d'au moins la moitié
 * du plus petit de ses salaires (un remboursement de frais reste à part), est lui aussi un salaire,
 * avec le mois budgétaire d'une paie.
 */
export function withInferredSalaries(transactions: Transaction[]): Transaction[] {
  const smallest = new Map<string, number>()
  for (const t of transactions) {
    if (!t.isSalary || t.amount <= 0) continue
    const key = merchantKey(t.label)
    smallest.set(key, Math.min(smallest.get(key) ?? Infinity, t.amount))
  }
  if (smallest.size === 0) return transactions
  return transactions.map((t) => {
    if (t.isSalary || t.amount <= 0 || t.flow === 'internal') return t
    const floor = smallest.get(merchantKey(t.label))
    if (floor === undefined || t.amount < floor / 2) return t
    return { ...t, isSalary: true, budgetMonth: budgetMonthOf(t.date, true) }
  })
}
