import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  INTERNAL,
  INTEREST,
  INVESTMENT,
  NOT_PLANNED,
  resolveCategory,
  SALARY,
  SAVINGS,
  type Settings,
} from './settings'
import type { Transaction } from './types'

const tx = (over: Partial<Transaction>): Transaction => ({
  id: 'x',
  account: 'bourso',
  bookedOn: '2026-09-10',
  date: '2026-09-10',
  budgetMonth: '2026-09',
  amount: -1000,
  kind: 'directDebit',
  flow: 'external',
  label: 'X',
  rawLabel: 'X',
  isSalary: false,
  ...over,
})

describe('catégorie de chaque opération', () => {
  it('toute opération en a une, système quand l’opération l’impose', () => {
    const cases: [Partial<Transaction>, string][] = [
      [{ flow: 'internal', kind: 'transfer' }, INTERNAL],
      [{ isSalary: true, kind: 'transfer', amount: 250000 }, SALARY],
      [{ account: 'tr', kind: 'interest', amount: 50 }, INTEREST],
      [{ account: 'livretA', kind: 'other', rawLabel: 'INTERETS 2025', amount: 4000 }, INTEREST],
      [{ account: 'pea', kind: 'trade' }, INVESTMENT],
      [{ account: 'livretA', kind: 'other' }, SAVINGS],
    ]
    for (const [over, categoryId] of cases) {
      expect(resolveCategory(tx(over), DEFAULT_SETTINGS)).toEqual({ categoryId, source: 'system' })
    }
  })

  it('une catégorie système ne se choisit pas, ni à la main ni par une règle', () => {
    const t = tx({ rawLabel: 'PRLV DIVERS' })
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      assignments: { x: SALARY },
      rules: [{ id: 'u', categoryId: INVESTMENT, contains: 'DIVERS' }, ...DEFAULT_SETTINGS.rules],
    }
    expect(resolveCategory(t, settings)).toEqual({ categoryId: 'misc', source: 'default' })
  })

  it('une dépense prévue s’ajoute à la catégorie sans la remplacer', () => {
    const t = tx({ rawLabel: 'PRLV SEPA EDF' })
    expect(resolveCategory(t, DEFAULT_SETTINGS)).toMatchObject({ categoryId: 'housing', plannedId: 'gas', source: 'rule' })
    // Reclassée à la main, elle reste rattachée à sa dépense prévue.
    const manual = { ...DEFAULT_SETTINGS, assignments: { x: 'subscriptions' } }
    expect(resolveCategory(t, manual)).toMatchObject({ categoryId: 'subscriptions', plannedId: 'gas', source: 'manual' })
  })

  it('le rattachement se choisit ou se retire à la main', () => {
    const t = tx({ rawLabel: 'PRLV SEPA EDF' })
    const detached = { ...DEFAULT_SETTINGS, plannedLinks: { x: NOT_PLANNED } }
    expect(resolveCategory(t, detached).plannedId).toBeUndefined()
    const linked = { ...DEFAULT_SETTINGS, plannedLinks: { x: 'rent' } }
    expect(resolveCategory(t, linked)).toMatchObject({ categoryId: 'housing', plannedId: 'rent' })
  })

  it('une dépense prévue se rattache quel que soit le compte qui la paie', () => {
    const t = tx({ account: 'tr', kind: 'card', rawLabel: 'EDF' })
    expect(resolveCategory(t, DEFAULT_SETTINGS)).toMatchObject({ categoryId: 'housing', plannedId: 'gas' })
  })
})

describe('repli', () => {
  it('une dépense inconnue va en Divers, une rentrée inconnue en Autres revenus', () => {
    expect(resolveCategory(tx({ amount: -1000 }), DEFAULT_SETTINGS)).toMatchObject({ categoryId: 'misc', source: 'default' })
    expect(resolveCategory(tx({ amount: 1000 }), DEFAULT_SETTINGS)).toMatchObject({ categoryId: 'otherIncome', source: 'default' })
  })

  it('suit une catégorie de revenu créée à la main sous ce nom, et sinon Divers', () => {
    const base = DEFAULT_SETTINGS.categories.filter((c) => c.nature !== 'income')
    const mine: Settings = { ...DEFAULT_SETTINGS, categories: [...base, { id: 'a1b2', name: 'Autres revenus', nature: 'income' }] }
    expect(resolveCategory(tx({ amount: 1000 }), mine).categoryId).toBe('a1b2')
    expect(resolveCategory(tx({ amount: 1000 }), { ...DEFAULT_SETTINGS, categories: base }).categoryId).toBe('misc')
  })
})
