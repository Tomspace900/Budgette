import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  FALLBACK,
  INTERNAL,
  INTEREST,
  INVESTMENT,
  isRetiredRule,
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
  it('toute opération en a une, détectée quand l’opération la désigne', () => {
    const cases: [Partial<Transaction>, string][] = [
      [{ flow: 'internal', kind: 'transfer' }, INTERNAL],
      [{ isSalary: true, kind: 'transfer', amount: 250000 }, SALARY],
      [{ account: 'tr', kind: 'interest', amount: 50 }, INTEREST],
      [{ account: 'livretA', kind: 'other', rawLabel: 'INTERETS 2025', amount: 4000 }, INTEREST],
      [{ account: 'tr', kind: 'trade', bankType: 'SAVEBACK', amount: 400 }, INTEREST],
      [{ account: 'pea', kind: 'trade' }, INVESTMENT],
      [{ account: 'livretA', kind: 'other' }, SAVINGS],
    ]
    for (const [over, categoryId] of cases) {
      expect(resolveCategory(tx(over), DEFAULT_SETTINGS)).toEqual({ categoryId, source: 'detected' })
    }
  })

  it('un choix manuel passe avant la détection, une règle non', () => {
    const paie = tx({ amount: 270000, kind: 'transfer', rawLabel: 'VIR MANTRA' })
    // La paie que la banque n'a pas reconnue se range à la main en Salaire.
    expect(resolveCategory(paie, { ...DEFAULT_SETTINGS, assignments: { x: SALARY } })).toMatchObject({ categoryId: SALARY, source: 'manual' })
    const interne = tx({ flow: 'internal', kind: 'transfer', rawLabel: 'VIR DIVERS' })
    const rule: Settings = { ...DEFAULT_SETTINGS, rules: [{ id: 'u', categoryId: 'shopping', contains: 'DIVERS' }] }
    expect(resolveCategory(interne, rule)).toEqual({ categoryId: INTERNAL, source: 'detected' })
    expect(resolveCategory(interne, { ...rule, assignments: { x: 'shopping' } }).categoryId).toBe('shopping')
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

describe('réglages d’une base vierge', () => {
  it('ne gardent que des règles qui rattachent à une dépense prévue ou laissent en « Divers »', () => {
    // Une règle d'enseigne sans dépense prévue serait retirée au chargement des réglages.
    expect(DEFAULT_SETTINGS.rules.filter(isRetiredRule)).toEqual([])
    expect(DEFAULT_SETTINGS.rules.every((r) => r.plannedId !== undefined || r.categoryId === FALLBACK)).toBe(true)
  })

  it('rattachent chaque règle à une catégorie et une dépense prévue existantes', () => {
    const categories = new Set(DEFAULT_SETTINGS.categories.map((c) => c.id))
    const planned = new Set(DEFAULT_SETTINGS.planned.map((p) => p.id))
    for (const r of DEFAULT_SETTINGS.rules) {
      expect(categories.has(r.categoryId)).toBe(true)
      if (r.plannedId) expect(planned.has(r.plannedId)).toBe(true)
    }
  })
})

