import type { Transaction } from './types'

export interface Pace {
  status: 'past' | 'current' | 'future'
  daysInMonth: number
  /**
   * Dernier jour pris en compte : pour le mois en cours, aujourd'hui, ou le jour du dernier relevé
   * s'il est plus ancien ; fin de mois sinon.
   */
  refDay: number
  /** Dépense cumulée en fin de journée, du 1er au jour de référence. */
  cumulative: number[]
  target: number
  spent: number
  left: number
  /** Jours dont la dépense n'est pas encore connue, aujourd'hui compris. */
  daysLeft: number
  /** Reste à dépenser par jour pour finir le mois à zéro ; null hors mois en cours. */
  perDay: number | null
  perWeek: number | null
  /** Atterrissage en fin de mois si le rythme actuel se maintient. */
  projected: number | null
}

/**
 * Rythme de consommation d'une enveloppe sur un mois, vu depuis la date `today` (YYYY-MM-DD).
 * `knownThrough`, date du dernier relevé : les jours qui la suivent ne sont pas encore vus, leur
 * dépense est inconnue et non nulle.
 */
export function computePace(
  transactions: Transaction[],
  target: number,
  month: string,
  today: string,
  knownThrough?: string,
): Pace {
  const [y, m] = month.split('-').map(Number)
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const currentMonth = today.slice(0, 7)
  const status = month < currentMonth ? 'past' : month > currentMonth ? 'future' : 'current'
  let refDay = status === 'current' ? Number(today.slice(8, 10)) : status === 'past' ? daysInMonth : 0
  // Jours entièrement vus : la journée en cours ne l'est pas encore.
  let seen = status === 'current' ? refDay - 1 : refDay
  if (status === 'current' && knownThrough !== undefined && knownThrough < today) {
    refDay = seen = knownThrough < `${month}-01` ? 0 : Number(knownThrough.slice(8, 10))
  }

  const perDaySpent = new Array<number>(daysInMonth).fill(0)
  for (const t of transactions) {
    if (t.date.slice(0, 7) === month) perDaySpent[Number(t.date.slice(8, 10)) - 1] -= t.amount
  }
  const cumulative: number[] = []
  let running = 0
  for (let d = 0; d < refDay; d++) {
    running += perDaySpent[d]
    cumulative.push(running)
  }

  const spent = running
  const left = target - spent
  const daysLeft = status === 'current' ? daysInMonth - seen : 0
  const perDay = status === 'current' ? Math.floor(left / daysLeft) : null
  return {
    status,
    daysInMonth,
    refDay,
    cumulative,
    target,
    spent,
    left,
    daysLeft,
    perDay,
    perWeek: perDay === null ? null : left >= 0 ? Math.min(left, perDay * 7) : perDay * 7,
    projected: status === 'current' && refDay > 0 ? Math.round((spent / refDay) * daysInMonth) : null,
  }
}

export function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
