import { describe, expect, it } from 'vitest'
import { computeMonth } from './budget'
import { DEFAULT_SETTINGS, type Settings } from './settings'
import type { Transaction } from './types'

const tx = (id: string, over: Partial<Transaction>): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: '2026-03-10',
  date: '2026-03-10',
  budgetMonth: '2026-03',
  amount: -1000,
  kind: 'card',
  flow: 'external',
  label: id,
  rawLabel: id,
  isSalary: false,
  ...over,
})

const settings: Settings = {
  ...DEFAULT_SETTINGS,
  startMonth: '2026-01',
  assignments: { courses: 'daily', resto: 'outings', mamie: 'giftsIn', vinted: 'otherIncome', canape: 'shopping', remb: 'outings' },
  targetHistory: [
    {
      from: '2026-01',
      targets: { salary: 250000, envelope: 50000, envelopeGroceries: 30000, dca: 20000, livretProvision: 10000, planned: {} },
    },
  ],
}

const march = [
  tx('paie', { isSalary: true, kind: 'transfer', amount: 260000 }),
  tx('courses', { amount: -12000 }),
  tx('resto', { amount: -4000 }),
  tx('remb', { amount: 1500, kind: 'transfer' }),
  tx('mamie', { amount: 10000, kind: 'transfer' }),
  tx('vinted', { amount: 2500, kind: 'transfer' }),
  tx('interets', { account: 'tr', kind: 'interest', amount: 300 }),
  tx('saveback', { account: 'tr', kind: 'trade', bankType: 'SAVEBACK', amount: 400 }),
  tx('livret-interets', { account: 'livretA', kind: 'other', rawLabel: 'INTERETS 2025', amount: 900 }),
  tx('canape', { amount: -90000 }),
]

describe('autres revenus et épargne réelle', () => {
  const b = computeMonth(march, '2026-03', settings, new Set(['canape']))

  it('un autre revenu sort du budget, un remboursement reste une dépense en moins', () => {
    // Courses et resto, moins le remboursement d'une part du resto.
    expect(b.envelope.spent).toBe(12000 + 4000 - 1500)
    expect(b.realSavings.otherIncome.transactions.map((t) => t.id)).toEqual([
      'mamie',
      'vinted',
      'interets',
      'saveback',
      'livret-interets',
    ])
    expect(b.realSavings.otherIncome.total).toBe(10000 + 2500 + 300 + 400 + 900)
    // Ni le cadeau ni la vente n'apparaissent dans les dépenses par catégorie.
    expect(b.categories.map((c) => c.id).sort()).toEqual(['daily', 'outings', 'shopping'])
    // Les intérêts du livret ne sont pas un versement.
    expect(b.lines.find((l) => l.id === 'livret')!.actual).toBe(0)
  })

  it('la marge suit le salaire réel, sans les bonus ni les exceptionnelles', () => {
    expect(b.cushion.left).toBe(260000 - 14500 - 10000 - 20000)
  })

  it("l'épargne réelle compte tous les revenus et toutes les dépenses", () => {
    const income = 260000 + 14100
    const spent = 14500 + 90000
    expect(b.realSavings).toMatchObject({ salary: 260000, spent, net: income - spent })
    expect(b.realSavings.rate).toBeCloseTo((income - spent) / income)
  })

  it("cumule l'épargne réelle depuis janvier de la même année", () => {
    const february = [tx('paie-fev', { isSalary: true, kind: 'transfer', amount: 250000, budgetMonth: '2026-02' })]
    const december = [tx('paie-dec', { isSalary: true, kind: 'transfer', amount: 250000, budgetMonth: '2025-12' })]
    const all = [...december, ...february, ...march]
    const year = computeMonth(all, '2026-03', settings, new Set(['canape'])).realSavings.year!
    expect(year.net).toBe(250000 + b.realSavings.net)
    expect(year.rate).toBeCloseTo(year.net / (250000 + 274100))
  })
})
