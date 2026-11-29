import { describe, expect, it } from 'vitest'
import type { MonthBudget } from '@/domain/budget'
import type { Settings } from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import type { MonthSummary } from '@/store/ledger'
import { buildBalanceData, buildHeatmapDays, buildSavingsAllocation } from './overviewMetrics'

const tx = (id: string, date: string, amount: number): Transaction => ({
  id,
  account: 'main',
  date,
  bookedOn: date,
  budgetMonth: date.slice(0, 7),
  amount,
  label: id,
  rawLabel: id,
  flow: 'external',
  kind: 'card',
  isSalary: false,
})

const minimalSettings: Pick<Settings, 'planned' | 'targetHistory' | 'savingsGoals'> = {
  planned: [{ id: 'rent', name: 'Loyer' }],
  savingsGoals: [
    { id: 'dca', name: 'PEA', type: 'investment' },
    { id: 'livret', name: 'Livret A', type: 'savings' },
  ],
  targetHistory: [
    {
      from: '2026-01',
      targets: {
        planned: { rent: 100000 },
        envelopes: { essential: 50000 },
        parts: {},
        defaultEnvelope: 'essential',
        incomes: { salary: 300000 },
        goals: { dca: 30000, livret: 20000 },
      },
    },
  ],
}

function makeBudget(overrides: Partial<MonthBudget> = {}): MonthBudget {
  return {
    month: '2026-11',
    isTransition: false,
    lines: [
      { id: 'rent', name: 'Loyer', group: 'expense', target: 100000, actual: 100000, transactions: [tx('r1', '2026-11-01', -100000)] },
      { id: 'essential', name: 'Essentiel', group: 'expense', target: 50000, actual: 60000, transactions: [tx('e1', '2026-11-05', -60000)] },
      { id: 'dca', name: 'PEA', group: 'savings', target: 30000, actual: 50000, transactions: [tx('i1', '2026-11-02', -50000)] },
      { id: 'livret', name: 'Livret A', group: 'savings', target: 20000, actual: 30000, transactions: [tx('l1', '2026-11-02', -30000)] },
    ],
    envelope: {
      target: 50000,
      spent: 60000,
      left: -10000,
      transactions: [tx('e1', '2026-11-05', -60000)],
      parts: [{ id: 'essential', name: 'Essentiel', group: 'expense', target: 50000, actual: 60000, transactions: [tx('e1', '2026-11-05', -60000)] }],
    },
    cushion: { target: 50000, left: 40000, cumulative: 0 },
    categories: [],
    exceptional: { total: 0, transactions: [] },
    smoothed: { total: 0, transactions: [] },
    realSavings: {
      expectedIncome: 300000,
      otherIncome: { total: 0, transactions: [] },
      spent: 160000,
      net: 140000,
      rate: 140000 / 300000,
      year: null,
    },
    saveback: 0,
    ...overrides,
  }
}

describe('overviewMetrics', () => {
  it('computes BalanceRing slices and 6-month averages on a positive month', () => {
    const summaries: MonthSummary[] = [
      {
        month: '2026-09',
        txCount: 10,
        unclassifiedCount: 0,
        cushionLeft: 0,
        spent: 180000,
        budget: 180000,
        expectedIncome: 300000,
        otherIncomeTotal: 0,
        realSavingsNet: 120000,
        exceptionalTotal: 0,
        categorySpent: {},
        saveback: 0,
      },
      {
        month: '2026-10',
        txCount: 10,
        unclassifiedCount: 0,
        cushionLeft: 0,
        spent: 150000,
        budget: 180000,
        expectedIncome: 300000,
        otherIncomeTotal: 0,
        realSavingsNet: 150000,
        exceptionalTotal: 0,
        categorySpent: {},
        saveback: 0,
      },
    ]

    const res = buildBalanceData(makeBudget(), summaries, minimalSettings, '2026-11')
    expect(res.centerValue).toBe('47 %')
    expect(res.centerLabel).toBe('épargné')
    expect(res.slices.map((s) => s.key)).toEqual(['fixes', 'life', 'savings'])
    expect(res.slices[0].pct).toBe(33)
    expect(res.slices[0].avgPct).toBe(33)
    expect(res.slices[2].avgPct).toBe(45)
  })

  it('switches BalanceRing to calm amber spending distribution on a negative month', () => {
    const negBudget = makeBudget({
      exceptional: { total: -200000, transactions: [tx('x1', '2026-11-10', -200000)] },
      realSavings: {
        expectedIncome: 300000,
        otherIncome: { total: 0, transactions: [] },
        spent: 360000,
        net: -60000,
        rate: -0.2,
        year: null,
      },
    })

    const res = buildBalanceData(negBudget, [], minimalSettings, '2026-11')
    expect(res.centerValue).toBe('120 %')
    expect(res.centerLabel).toBe('des revenus')
    expect(res.centerColor).toBe('var(--warn)')
    expect(res.slices.map((s) => s.key)).toEqual(['fixes', 'life', 'exc'])
  })

  it('aggregates invested vs livrets in buildSavingsAllocation', () => {
    const alloc = buildSavingsAllocation(makeBudget(), minimalSettings)
    expect(alloc.net).toBe(140000)
    expect(alloc.invested).toBe(50000)
    expect(alloc.livrets).toBe(30000)
    expect(alloc.investedTxs).toHaveLength(1)
    expect(alloc.livretsTxs).toHaveLength(1)
  })

  it('builds calendar heatmap days with Monday offset and filters out other months', () => {
    // 2026-11-01 is a Sunday -> Monday-first offset = 6, 30 days
    const { offset, days } = buildHeatmapDays(
      '2026-11',
      [
        tx('a', '2026-11-05', -2500),
        tx('b', '2026-11-05', -1500),
        tx('c', '2026-10-28', -9900), // smoothed from previous month -> ignored
      ],
      '2026-11-20',
    )
    expect(offset).toBe(6)
    expect(days).toHaveLength(30)
    expect(days[4].spent).toBe(4000)
    expect(days[4].transactions).toHaveLength(2)
    expect(days[4].isFuture).toBe(false)
    expect(days[24].isFuture).toBe(true)
  })
})
