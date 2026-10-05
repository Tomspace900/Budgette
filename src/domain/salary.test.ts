import { describe, expect, it } from 'vitest'
import { withSalaries } from './salary'
import { DEFAULT_SETTINGS, SALARY, type Settings } from './settings'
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

const settings = (over: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...over })

describe('salaire non reconnu par la banque', () => {
  const known = tx('avril', { isSalary: true, amount: 264648, date: '2026-04-30', budgetMonth: '2026-05' })

  it('un virement du même payeur, de montant comparable, est un salaire avec le mois d’une paie', () => {
    const [, june] = withSalaries([known, tx('juin', {})], settings())
    expect(june).toMatchObject({ isSalary: true, budgetMonth: '2026-06' })
  })

  it('un petit remboursement du même payeur, un autre payeur ou une dépense restent tels quels', () => {
    const others = [
      tx('frais', { amount: 4500 }),
      tx('autre', { label: 'MAMIE' }),
      tx('debit', { amount: -270000 }),
    ]
    expect(withSalaries([known, ...others], settings()).slice(1)).toEqual(others)
  })
})

describe('le mois d’un salaire suit sa catégorie', () => {
  // Une banque qui ne reconnaît jamais le salaire.
  const ce = (id: string, date: string) =>
    tx(id, { account: 'ce', date, bookedOn: date, budgetMonth: date.slice(0, 7), label: 'ACME', rawLabel: 'VIR ACME' })

  it('un salaire classé à la main et versé à partir du 25 finance le mois suivant', () => {
    const [paid] = withSalaries([ce('mai', '2026-05-28')], settings({ assignments: { mai: SALARY } }))
    expect(paid.budgetMonth).toBe('2026-06')
  })

  it('une règle vers « Salaire » vaut un classement manuel', () => {
    const rules = [{ id: 'paie', categoryId: SALARY, contains: 'ACME' }]
    const [paid] = withSalaries([ce('mai', '2026-05-28')], settings({ rules }))
    expect(paid.budgetMonth).toBe('2026-06')
  })

  it('un salaire classé à la main fait reconnaître les paies suivantes du même payeur', () => {
    const [, june] = withSalaries(
      [ce('mai', '2026-05-28'), ce('juin', '2026-06-29')],
      settings({ assignments: { mai: SALARY } }),
    )
    expect(june).toMatchObject({ isSalary: true, budgetMonth: '2026-07' })
  })

  it('une opération que la banque prend pour un salaire, classée ailleurs, revient au mois de sa date', () => {
    const bonus = tx('prime', { isSalary: true, date: '2026-05-28', budgetMonth: '2026-06' })
    const [moved] = withSalaries([bonus], settings({ assignments: { prime: 'giftsIn' } }))
    expect(moved.budgetMonth).toBe('2026-05')
  })

  it('rien à changer : la liste reçue est rendue telle quelle', () => {
    const list = [ce('mai', '2026-05-28')]
    expect(withSalaries(list, settings())).toBe(list)
  })
})
