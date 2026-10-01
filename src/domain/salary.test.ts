import { describe, expect, it } from 'vitest'
import { withInferredSalaries } from './salary'
import type { Transaction } from './types'

const tx = (id: string, over: Partial<Transaction>): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: '2026-05-29',
  date: '2026-05-29',
  budgetMonth: '2026-05',
  amount: 270000,
  kind: 'transfer',
  flow: 'external',
  label: 'MANTRA',
  rawLabel: 'VIR SEPA MANTRA',
  isSalary: false,
  ...over,
})

describe('salaire non reconnu par la banque', () => {
  const known = tx('avril', { isSalary: true, amount: 264648, date: '2026-04-30', budgetMonth: '2026-05' })

  it('un virement du même payeur, de montant comparable, est un salaire avec le mois d’une paie', () => {
    const [, june] = withInferredSalaries([known, tx('juin', {})])
    expect(june).toMatchObject({ isSalary: true, budgetMonth: '2026-06' })
  })

  it('un petit remboursement du même payeur, un autre payeur ou une dépense restent tels quels', () => {
    const others = [
      tx('frais', { amount: 4500 }),
      tx('autre', { label: 'MAMIE' }),
      tx('debit', { amount: -270000 }),
    ]
    expect(withInferredSalaries([known, ...others]).slice(1)).toEqual(others)
  })
})
