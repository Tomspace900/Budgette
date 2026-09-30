import { describe, expect, it } from 'vitest'
import { budgetMonthOf } from './budgetMonth'
import { parseFrenchAmount } from './money'

describe('montants', () => {
  it('lit le format français avec séparateur de milliers', () => {
    expect(parseFrenchAmount('-1 500,00')).toBe(-150000)
    expect(parseFrenchAmount('2\u202f500,40')).toBe(250040)
    expect(parseFrenchAmount('-0,92')).toBe(-92)
  })
})

describe('mois budgétaire', () => {
  it('rattache le salaire de fin de mois au mois suivant', () => {
    expect(budgetMonthOf('2026-09-30', true)).toBe('2026-10')
    expect(budgetMonthOf('2026-12-31', true)).toBe('2027-01')
    expect(budgetMonthOf('2026-09-01', true)).toBe('2026-09')
    expect(budgetMonthOf('2026-09-30', false)).toBe('2026-09')
  })
})
