import { describe, expect, it } from 'vitest'
import { computePace } from './pace'
import type { Transaction } from './types'

const tx = (id: string, date: string, amount: number): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: date,
  date,
  budgetMonth: date.slice(0, 7),
  amount,
  kind: 'card',
  flow: 'external',
  label: id,
  rawLabel: id,
  isSalary: false,
})

// Octobre : 31 jours, 600 € de budget, 200 € dépensés du 1er au 10.
const ops = [tx('a', '2026-10-02', -10000), tx('b', '2026-10-10', -10000)]

describe('rythme du budget quotidien', () => {
  it('relevés à jour : le reste se répartit sur les jours restants, aujourd’hui compris', () => {
    const pace = computePace(ops, 60000, '2026-10', '2026-10-21', '2026-10-21')
    expect(pace).toMatchObject({ refDay: 21, spent: 20000, daysLeft: 11, perDay: Math.floor(40000 / 11) })
    expect(pace.projected).toBe(Math.round((20000 / 21) * 31))
  })

  it('relevés en retard : les jours pas encore vus comptent comme à venir, le rythme s’arrête au relevé', () => {
    const pace = computePace(ops, 60000, '2026-10', '2026-10-21', '2026-10-10')
    expect(pace).toMatchObject({ refDay: 10, spent: 20000, daysLeft: 21, perDay: Math.floor(40000 / 21) })
    expect(pace.projected).toBe(62000)
  })

  it('aucun relevé du mois : tout le budget reste, sans projection', () => {
    const pace = computePace([], 60000, '2026-10', '2026-10-05', '2026-09-30')
    expect(pace).toMatchObject({ refDay: 0, spent: 0, daysLeft: 31, perDay: Math.floor(60000 / 31), projected: null })
  })
})
