import { describe, expect, it } from 'vitest'
import { project } from './projection'

const base = { startMonth: '2026-10', startValue: 0, monthlyContribution: 0, lumpSums: [], annualRate: 0, years: 1 }

describe('projection', () => {
  it('sans rendement, la valeur égale les versements', () => {
    const points = project({ ...base, startValue: 100000, monthlyContribution: 30000, years: 2 })
    expect(points).toHaveLength(25)
    expect(points[0]).toEqual({ month: '2026-09', contributed: 100000, value: 100000 })
    expect(points.at(-1)).toEqual({ month: '2028-09', contributed: 100000 + 24 * 30000, value: 100000 + 24 * 30000 })
  })

  it('capitalise chaque mois au taux annuel équivalent', () => {
    const points = project({ ...base, startValue: 100000, annualRate: 0.12 })
    expect(points.at(-1)!.value).toBe(112000)
    expect(points.at(-1)!.contributed).toBe(100000)
  })

  it('un versement mensuel de début de mois travaille dès le premier mois', () => {
    const [, first] = project({ ...base, monthlyContribution: 30000, annualRate: 0.12 })
    expect(first.value).toBe(Math.round(30000 * 1.12 ** (1 / 12)))
  })

  it('ajoute les versements ponctuels au bon mois et ignore ceux hors horizon', () => {
    const points = project({
      ...base,
      lumpSums: [
        { month: '2026-12', amount: 150000 },
        { month: '2027-03', amount: 150000 },
        { month: '2030-01', amount: 150000 },
      ],
    })
    expect(points.find((p) => p.month === '2026-11')!.contributed).toBe(0)
    expect(points.find((p) => p.month === '2026-12')!.contributed).toBe(150000)
    expect(points.at(-1)!.contributed).toBe(300000)
  })

  it('plus de rendement donne plus de valeur, à versements égaux', () => {
    const at = (annualRate: number) =>
      project({ ...base, monthlyContribution: 30000, annualRate, years: 10 }).at(-1)!
    expect(at(0.07).value).toBeGreaterThan(at(0.04).value)
    expect(at(0.07).contributed).toBe(at(0.04).contributed)
  })
})
