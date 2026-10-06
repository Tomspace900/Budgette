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

describe('le mois du revenu de référence', () => {
  // Une banque qui ne reconnaît jamais le salaire.
  const ce = (id: string, date: string) =>
    tx(id, { account: 'ce', date, bookedOn: date, budgetMonth: date.slice(0, 7), label: 'ACME', rawLabel: 'VIR ACME' })

  it('un salaire rattaché à la main au revenu de référence et versé à partir du 25 finance le mois suivant', () => {
    const manual = settings({ assignments: { mai: SALARY }, plannedLinks: { mai: 'salary' } })
    expect(withSalaries([ce('mai', '2026-05-28')], manual)[0].budgetMonth).toBe('2026-06')
    // Classé en Salaire sans rattachement : rien ne bouge.
    expect(withSalaries([ce('mai', '2026-05-28')], settings({ assignments: { mai: SALARY } }))[0].budgetMonth).toBe('2026-05')
  })

  it('une règle qui rattache au revenu de référence vaut un choix manuel', () => {
    const rules = [{ id: 'paie', categoryId: SALARY, plannedId: 'salary', contains: 'ACME' }]
    const [paid] = withSalaries([ce('mai', '2026-05-28')], settings({ rules }))
    expect(paid.budgetMonth).toBe('2026-06')
  })

  it('ce que la banque prend pour un salaire, sans règle ni choix, revient au mois de sa date', () => {
    const bonus = tx('prime', { isSalary: true, date: '2026-05-28', budgetMonth: '2026-06' })
    const [moved] = withSalaries([bonus], settings())
    expect(moved.budgetMonth).toBe('2026-05')
  })

  it('un autre revenu versé en fin de mois reste à son mois', () => {
    const interets = tx('interets', { date: '2026-12-31', budgetMonth: '2026-12', label: 'INTERETS' })
    const [paid] = withSalaries([interets], settings({ assignments: { interets: 'interest' } }))
    expect(paid.budgetMonth).toBe('2026-12')
  })

  it('seul le revenu de référence passe au mois suivant', () => {
    // Un autre revenu prévu, versé le 28 pour son propre mois, y reste.
    const caf = settings({
      incomes: [...DEFAULT_SETTINGS.incomes!, { id: 'caf', name: 'CAF' }],
      assignments: { mai: 'benefits' },
      plannedLinks: { mai: 'caf' },
    })
    expect(withSalaries([ce('mai', '2026-05-28')], caf)[0].budgetMonth).toBe('2026-05')
    expect(withSalaries([ce('mai', '2026-05-28')], { ...caf, referenceIncome: 'caf' })[0].budgetMonth).toBe('2026-06')
  })

  it('rien à changer : la liste reçue est rendue telle quelle', () => {
    const list = [ce('mai', '2026-05-28')]
    expect(withSalaries(list, settings())).toBe(list)
  })
})
