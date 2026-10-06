import { budgetMonthOf } from './budgetMonth'
import { isExpectedIncome, type Settings } from './settings'
import type { Transaction } from './types'

/**
 * Mois budgétaire des opérations du revenu prévu (le salaire) : versées à partir du 25, elles
 * financent le mois suivant, quelle que soit la façon dont elles y sont classées (règle ou choix
 * manuel) ; une opération qui en sort revient au mois de sa date.
 * Calculé à chaque lecture : un classement modifié déplace aussitôt l'opération de mois.
 */
export function withSalaries(transactions: Transaction[], settings: Settings): Transaction[] {
  let changed = false
  const result = transactions.map((t) => {
    const budgetMonth = budgetMonthOf(t.date, isExpectedIncome(t, settings))
    if (budgetMonth === t.budgetMonth) return t
    changed = true
    return { ...t, budgetMonth }
  })
  return changed ? result : transactions
}
