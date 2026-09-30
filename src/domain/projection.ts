import { shiftMonth } from './budgetMonth'

export interface ProjectionInput {
  /** Premier mois projeté (YYYY-MM). */
  startMonth: string
  /** Valeur du portefeuille au départ, en centimes. */
  startValue: number
  monthlyContribution: number
  /** Versements ponctuels, par mois. */
  lumpSums: { month: string; amount: number }[]
  /** Rendement annuel supposé, par exemple 0.05 pour 5 %. */
  annualRate: number
  years: number
}

export interface ProjectionPoint {
  month: string
  /** Total versé depuis le départ, valeur initiale comprise. */
  contributed: number
  value: number
}

/**
 * Projection à rendement constant, capitalisé chaque mois. Les versements
 * arrivent en début de mois. Le point d'indice 0 est la situation de départ.
 */
export function project(input: ProjectionInput): ProjectionPoint[] {
  const monthlyRate = (1 + input.annualRate) ** (1 / 12) - 1
  const lumps = new Map<string, number>()
  for (const l of input.lumpSums) lumps.set(l.month, (lumps.get(l.month) ?? 0) + l.amount)

  let contributed = input.startValue
  let value = input.startValue
  const points: ProjectionPoint[] = [{ month: shiftMonth(input.startMonth, -1), contributed, value }]
  for (let i = 0; i < input.years * 12; i++) {
    const month = shiftMonth(input.startMonth, i)
    const paid = input.monthlyContribution + (lumps.get(month) ?? 0)
    contributed += paid
    value = (value + paid) * (1 + monthlyRate)
    points.push({ month, contributed, value: Math.round(value) })
  }
  return points
}
