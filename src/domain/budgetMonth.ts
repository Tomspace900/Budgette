/** Un salaire versé à partir de ce jour finance le mois suivant (paie reçue entre le 30 et le 5). */
const SALARY_ROLLOVER_DAY = 25

/** Mois budgétaire = mois calendaire de l'opération, sauf le salaire de fin de mois. */
export function budgetMonthOf(date: string, isSalary: boolean): string {
  const month = date.slice(0, 7)
  if (isSalary && Number(date.slice(8, 10)) >= SALARY_ROLLOVER_DAY) {
    return nextMonth(month)
  }
  return month
}

export function nextMonth(month: string): string {
  return shiftMonth(month, 1)
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export function formatMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  const text = new Intl.DateTimeFormat('fr-FR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 1)))
  return text.charAt(0).toUpperCase() + text.slice(1)
}
