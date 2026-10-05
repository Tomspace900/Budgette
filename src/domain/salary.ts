import { budgetMonthOf } from './budgetMonth'
import { merchantKey, type Settings, transactionNature } from './settings'
import type { Transaction } from './types'

/**
 * Salaires, d'après la catégorie de chaque opération (choix manuel, détection ou règle), et non
 * seulement d'après la banque :
 * - la banque ne reconnaît pas toujours le salaire, et certaines ne le reconnaissent jamais. Un
 *   virement reçu du même payeur qu'un salaire, d'au moins la moitié du plus petit de ses
 *   salaires (un remboursement de frais reste à part), est lui aussi un salaire ;
 * - le mois budgétaire suit la catégorie : un salaire versé à partir du 25 finance le mois
 *   suivant, qu'il soit reconnu par la banque ou classé à la main, et une opération sortie de
 *   « Salaire » revient au mois de sa date.
 * Calculé à chaque lecture : un classement modifié déplace aussitôt l'opération de mois.
 */
export function withSalaries(transactions: Transaction[], settings: Settings): Transaction[] {
  const isSalary = (t: Transaction) => transactionNature(t, settings) === 'salary'
  const smallest = new Map<string, number>()
  for (const t of transactions) {
    if (t.amount <= 0 || !isSalary(t)) continue
    const key = merchantKey(t.label)
    smallest.set(key, Math.min(smallest.get(key) ?? Infinity, t.amount))
  }
  let changed = false
  const result = transactions.map((t) => {
    let next = t
    const floor = smallest.get(merchantKey(t.label))
    if (!t.isSalary && t.amount > 0 && t.flow !== 'internal' && floor !== undefined && t.amount >= floor / 2) {
      next = { ...t, isSalary: true }
    }
    const budgetMonth = budgetMonthOf(next.date, isSalary(next))
    if (budgetMonth !== next.budgetMonth) next = { ...next, budgetMonth }
    if (next !== t) changed = true
    return next
  })
  return changed ? result : transactions
}
