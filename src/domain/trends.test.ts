import { describe, expect, it } from 'vitest'
import { EMPTY_TARGETS, type Settings } from './settings'
import { categoryAverages, monthlySpending, savingsHistory } from './trends'
import type { Transaction } from './types'
import { TEST_ACCOUNTS, TEST_SETTINGS } from './testSettings'

const tx = (id: string, over: Partial<Transaction>): Transaction => ({
  id,
  account: 'tr',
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
  ...TEST_SETTINGS,
  rules: [{ id: 'u-1', categoryId: 'shopping', contains: 'BOUTIQUE' }, ...TEST_SETTINGS.rules],
  targetHistory: [
    {
      from: '2026-01',
      targets: { ...EMPTY_TARGETS, incomes: { salary: 250000 }, envelopes: { essential: 25000, pleasure: 15000 }, goals: { dca: 30000, livret: 25000 }, planned: { rent: 80000 } },
    },
  ],
}

const spending = [
  tx('jan', { label: 'BOUTIQUE', date: '2026-01-05', budgetMonth: '2026-01', amount: -3000 }),
  tx('feb', { label: 'BOUTIQUE', date: '2026-02-05', budgetMonth: '2026-02', amount: -6000 }),
  tx('mar', { label: 'BOUTIQUE', date: '2026-03-05', budgetMonth: '2026-03', amount: -9000 }),
  tx('big', { account: 'bourso', label: 'BOUTIQUE', date: '2026-03-06', budgetMonth: '2026-03', amount: -50000 }),
]

describe('tendances', () => {
  it('donne les dépenses de chaque mois, hors exceptionnelles, face au budget de dépenses', () => {
    const result = monthlySpending(spending, ['2026-01', '2026-02', '2026-03'], settings, new Set(['big']))
    expect(result.map((m) => m.spent)).toEqual([3000, 6000, 9000])
    // Dépenses prévues (loyer) plus courses et sorties.
    expect(result[0].budget).toBe(80000 + 40000)
  })

  it('compte les dépenses comme la marge : annuelles et lissées pour leur part', () => {
    const withYearly: Settings = {
      ...settings,
      planned: settings.planned.map((p) => (p.id === 'insurance' ? { ...p, period: 'yearly' } : p)),
      smoothing: { velo: 10 },
      targetHistory: [{ from: '2026-01', targets: { ...settings.targetHistory[0].targets, planned: { rent: 80000, insurance: 24000 } } }],
    }
    const ops = [
      tx('maif', { label: 'MAIF', kind: 'directDebit', amount: -24000 }),
      tx('velo', { label: 'BOUTIQUE', amount: -50000 }),
    ]
    const [march] = monthlySpending(ops, ['2026-03'], withYearly, new Set())
    expect(march).toEqual({ month: '2026-03', spent: 2000 + 5000, budget: 80000 + 2000 + 40000 })
  })

  it('fait la moyenne des mois précédents, un mois sans dépense comptant pour zéro', () => {
    const months = ['2026-01', '2026-02', '2026-03']
    const averages = categoryAverages(spending, '2026-03', months, settings, new Set())
    expect(averages.get('shopping')).toBe(4500)
    // Le mois affiché n'entre pas dans sa propre moyenne.
    expect(categoryAverages(spending, '2026-01', months, settings, new Set()).size).toBe(0)
  })

  it("reconstitue le solde du Livret A à rebours et cumule les versements sur le PEA", () => {
    const history = savingsHistory(
      [
        tx('l1', { account: 'livretA', kind: 'transfer', date: '2026-01-03', amount: 25000 }),
        tx('l2', { account: 'livretA', kind: 'transfer', date: '2026-03-03', amount: -100000 }),
        tx('p1', { account: 'pea', kind: 'trade', date: '2026-01-10', amount: -30000, fee: -100 }),
        tx('p2', { account: 'pea', kind: 'trade', date: '2026-03-10', amount: -130000 }),
      ],
      { livretA: { amount: 500000, asOf: '2026-03-31' } },
      0,
      TEST_ACCOUNTS,
    )
    expect(history).toEqual([
      { month: '2026-01', livret: 600000, pea: 30100 },
      // Février n'a aucune opération : il apparaît quand même, au solde de janvier.
      { month: '2026-02', livret: 600000, pea: 30100 },
      { month: '2026-03', livret: 500000, pea: 160100 },
    ])
  })

  it('sans solde connu, le Livret A reste vide plutôt que faux', () => {
    const history = savingsHistory([tx('p1', { account: 'pea', kind: 'trade', date: '2026-01-10', amount: -30000 })], {}, 0, TEST_ACCOUNTS)
    expect(history).toEqual([{ month: '2026-01', livret: null, pea: 30000 }])
  })

  it("ajoute au PEA ce qui y était versé avant le premier relevé", () => {
    const history = savingsHistory(
      [tx('p1', { account: 'pea', kind: 'trade', date: '2026-01-10', amount: -30000 })],
      {},
      500000,
      TEST_ACCOUNTS,
    )
    expect(history).toEqual([{ month: '2026-01', livret: null, pea: 530000 }])
  })
})
