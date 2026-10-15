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

function nextMonth(month: string): string {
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

/**
 * Période d'un budget : « Septembre 2026 », « Septembre → novembre 2026 », « Depuis octobre 2026 » ;
 * en abrégé, « Sept. → nov. 2026 ».
 */
export function formatPeriod(from: string, to?: string, short = false): string {
  const format = short ? formatShortMonth : formatMonth
  if (to === undefined) return `Depuis ${format(from).toLowerCase()}`
  if (to === from) return format(from)
  const start = from.slice(0, 4) === to.slice(0, 4) ? format(from).replace(/ \d{4}$/, '') : format(from)
  return `${start} → ${format(to).toLowerCase()}`
}

/** Mois en abrégé : « Janv. 2026 ». */
export function formatShortMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  const text = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  )
  return text.charAt(0).toUpperCase() + text.slice(1)
}
