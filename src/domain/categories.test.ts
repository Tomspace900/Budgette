import { describe, expect, it } from 'vitest'
import type { Account } from './accounts'
import {
  DEFAULT_SETTINGS,
  EMPTY_TARGETS,
  INTERNAL,
  INVESTMENT,
  isRequiredCategory,
  normalizeSettings,
  OTHER_INCOME,
  NOT_PLANNED,
  resolveCategory,
  SALARY,
  type SavedSettings,
  SAVINGS,
  type Settings,
  withAccountRules,
} from './settings'
import type { Transaction } from './types'
import { TEST_SETTINGS } from './testSettings'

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
  it('seul un virement entre mes comptes est classé d’office ; le reste suit les règles', () => {
    expect(resolveCategory(tx({ flow: 'internal', kind: 'transfer' }), TEST_SETTINGS)).toEqual({ categoryId: INTERNAL, source: 'internal' })
    // Salaire reconnu par la banque, intérêts, ordre de bourse, livret : rien sans règle.
    const cases: Partial<Transaction>[] = [
      { isSalary: true, kind: 'transfer', amount: 250000 },
      { account: 'tr', kind: 'interest', amount: 50 },
      { account: 'pea', kind: 'trade', amount: -10000 },
      { account: 'livretA', kind: 'other', amount: -50000 },
    ]
    for (const over of cases) expect(resolveCategory(tx(over), TEST_SETTINGS).source).toBe('default')
    const paie = tx({ amount: 270000, kind: 'transfer', rawLabel: 'VIR ACME' })
    const salary: Settings = { ...TEST_SETTINGS, rules: [{ id: 'paie', categoryId: SALARY, contains: 'ACME' }] }
    expect(resolveCategory(paie, salary)).toMatchObject({ categoryId: SALARY, source: 'rule' })
  })

  it('un choix manuel passe avant le virement interne, une règle non', () => {
    const interne = tx({ flow: 'internal', kind: 'transfer', rawLabel: 'VIR DIVERS' })
    const rule: Settings = { ...TEST_SETTINGS, rules: [{ id: 'u', categoryId: 'shopping', contains: 'DIVERS' }] }
    expect(resolveCategory(interne, rule)).toEqual({ categoryId: INTERNAL, source: 'internal' })
    expect(resolveCategory(interne, { ...rule, assignments: { x: 'shopping' } }).categoryId).toBe('shopping')
  })

  it('une dépense prévue s’ajoute à la catégorie sans la remplacer', () => {
    const t = tx({ rawLabel: 'PRLV SEPA EDF' })
    expect(resolveCategory(t, TEST_SETTINGS)).toMatchObject({ categoryId: 'housing', plannedId: 'gas', source: 'rule' })
    // Reclassée à la main, elle reste rattachée à sa dépense prévue.
    const manual = { ...TEST_SETTINGS, assignments: { x: 'subscriptions' } }
    expect(resolveCategory(t, manual)).toMatchObject({ categoryId: 'subscriptions', plannedId: 'gas', source: 'manual' })
  })

  it('le rattachement se choisit ou se retire à la main', () => {
    const t = tx({ rawLabel: 'PRLV SEPA EDF' })
    const detached = { ...TEST_SETTINGS, plannedLinks: { x: NOT_PLANNED } }
    expect(resolveCategory(t, detached).plannedId).toBeUndefined()
    const linked = { ...TEST_SETTINGS, plannedLinks: { x: 'rent' } }
    expect(resolveCategory(t, linked)).toMatchObject({ categoryId: 'housing', plannedId: 'rent' })
  })

  it('une dépense prévue se rattache quel que soit le compte qui la paie', () => {
    const t = tx({ account: 'tr', kind: 'card', rawLabel: 'EDF' })
    expect(resolveCategory(t, TEST_SETTINGS)).toMatchObject({ categoryId: 'housing', plannedId: 'gas' })
  })
})

describe('repli', () => {
  it('une dépense inconnue va en Divers, une rentrée inconnue en Autres revenus', () => {
    expect(resolveCategory(tx({ amount: -1000 }), TEST_SETTINGS)).toMatchObject({ categoryId: 'misc', source: 'default' })
    expect(resolveCategory(tx({ amount: 1000 }), TEST_SETTINGS)).toMatchObject({ categoryId: 'otherIncome', source: 'default' })
  })

  it('suit une catégorie de revenu créée à la main sous ce nom, et sinon Divers', () => {
    const base = TEST_SETTINGS.categories.filter((c) => c.nature !== 'income')
    const mine: Settings = { ...TEST_SETTINGS, categories: [...base, { id: 'a1b2', name: 'Autres revenus', nature: 'income' }] }
    expect(resolveCategory(tx({ amount: 1000 }), mine).categoryId).toBe('a1b2')
    expect(resolveCategory(tx({ amount: 1000 }), { ...TEST_SETTINGS, categories: base }).categoryId).toBe('misc')
  })
})

describe('réglages d’une base vierge', () => {
  it('n’ont ni dépense prévue ni règle : ce qui est propre à chacun se règle dans l’application', () => {
    expect(DEFAULT_SETTINGS.planned).toEqual([])
    expect(DEFAULT_SETTINGS.rules).toEqual([])
  })

  it('seules les catégories que le code désigne sont indispensables', () => {
    expect([OTHER_INCOME, 'misc', INTERNAL].every(isRequiredCategory)).toBe(true)
    expect([SALARY, SAVINGS, INVESTMENT, 'daily', 'shopping'].some(isRequiredCategory)).toBe(false)
  })

  it('le salaire est une catégorie de revenu comme une autre ; seules les règles rattachent au revenu prévu', () => {
    expect(DEFAULT_SETTINGS.categories.find((c) => c.id === SALARY)).toEqual({ id: SALARY, name: 'Salaire', nature: 'income' })
  })
})

describe('réglages enregistrés', () => {
  const { assignments: _a, plannedLinks: _p, smoothing: _s, ...stored } = DEFAULT_SETTINGS

  it('l’ancienne nature « salaire » devient un revenu, sans rattachement de catégorie', () => {
    const saved: SavedSettings = {
      ...stored,
      categories: [
        ...stored.categories.filter((c) => c.id !== SALARY),
        { id: SALARY, name: 'Paie', builtin: true, nature: 'salary' },
        { id: 'prime', name: 'Primes', nature: 'salary' },
      ],
    }
    const categories = normalizeSettings(saved).categories
    expect(categories.find((c) => c.id === SALARY)).toEqual({ id: SALARY, name: 'Paie', builtin: true, nature: 'income' })
    expect(categories.find((c) => c.id === 'prime')).toEqual({ id: 'prime', name: 'Primes', nature: 'income' })
  })

  it('une catégorie d’avant les natures reçoit la sienne', () => {
    const saved: SavedSettings = { ...stored, categories: [{ id: SAVINGS, name: 'Épargne' }, { id: SALARY, name: 'Salaire' }] }
    const categories = normalizeSettings(saved).categories
    expect(categories.find((c) => c.id === SAVINGS)?.nature).toBe('savings')
    expect(categories.find((c) => c.id === SALARY)).toEqual({ id: SALARY, name: 'Salaire', nature: 'income' })
  })

  it('avant les enveloppes : Essentiel et Plaisir deviennent des enveloppes, chaque dépense reçoit la sienne dans chaque budget', () => {
    const { envelopes: _e, incomes: _i, referenceIncome: _r, ...before } = stored
    const { parts: _parts, ...targets } = stored.targetHistory[0].targets
    const saved: SavedSettings = {
      ...before,
      targetHistory: [{ from: '2026-01', targets: { ...targets, envelopes: { essential: 30000 } } }],
      categories: [
        { id: 'housing', name: 'Logement' },
        { id: 'outings', name: 'Restos' },
        { id: 'mine', name: 'Sport' },
        { id: 'transport', name: 'Transports', part: 'pleasure' },
        { id: 'travel', name: 'Voyages', plannedId: 'holidays' },
        { id: SALARY, name: 'Salaire', nature: 'salary' },
        { id: 'giftsIn', name: 'Cadeaux reçus', nature: 'income', plannedId: 'unknown' },
      ],
    }
    const next = normalizeSettings(saved)
    expect(next.envelopes).toEqual([
      { id: 'essential', name: 'Essentiel' },
      { id: 'pleasure', name: 'Plaisir' },
    ])
    expect(next).toMatchObject({ incomes: [{ id: 'salary', name: 'Salaire' }], referenceIncome: 'salary' })
    const byId = (id: string) => next.categories.find((c) => c.id === id)
    // L'enveloppe passe de la catégorie au budget, qui reçoit toutes les enveloppes. Une enveloppe
    // choisie reste ; une catégorie ne rattache plus à aucune ligne prévue.
    expect(next.targetHistory[0].targets).toMatchObject({
      envelopes: { essential: 30000, pleasure: 0 },
      parts: { housing: 'essential', outings: 'pleasure', mine: 'pleasure', transport: 'pleasure', travel: 'pleasure' },
    })
    expect(byId('transport')).toEqual({ id: 'transport', name: 'Transports' })
    expect(byId('travel')).toEqual({ id: 'travel', name: 'Voyages' })
    expect(byId(SALARY)).toEqual({ id: SALARY, name: 'Salaire', nature: 'income' })
    expect(byId('giftsIn')).toEqual({ id: 'giftsIn', name: 'Cadeaux reçus', nature: 'income' })
    // Une seconde fois, rien ne change.
    expect(normalizeSettings(next)).toBe(next)
  })

  it('avant les listes : chaque cible rejoint la sienne ; une ligne sans cible reste hors des budgets', () => {
    const saved: SavedSettings = {
      ...stored,
      planned: [
        { id: 'rent', name: 'Loyer' },
        { id: 'gym', name: 'Sport' },
      ],
      targetHistory: [
        {
          from: '2026-01',
          targets: { salary: 250000, envelope: 50000, envelopeGroceries: 30000, dca: 20000, livretProvision: 10000, planned: { rent: 80000 } },
        },
        { from: '2026-06', targets: { ...EMPTY_TARGETS, planned: { rent: 85000 }, parts: undefined, defaultEnvelope: undefined } },
      ],
    }
    const next = normalizeSettings(saved)
    expect(next.targetHistory.map((h) => h.targets)).toEqual([
      {
        ...EMPTY_TARGETS,
        incomes: { salary: 250000 },
        envelopes: { essential: 30000, pleasure: 20000 },
        goals: { dca: 20000, livret: 10000 },
        planned: { rent: 80000 },
        parts: stored.targetHistory[0].targets.parts,
        defaultEnvelope: 'pleasure',
      },
      // Un budget aux listes déjà là les garde ; il reçoit les enveloppes, à zéro.
      { ...EMPTY_TARGETS, planned: { rent: 85000 }, envelopes: { essential: 0, pleasure: 0 }, parts: stored.targetHistory[0].targets.parts, defaultEnvelope: 'pleasure' },
    ])
    expect(normalizeSettings(next)).toBe(next)
  })

  it('rien à changer : le même objet', () => {
    expect(normalizeSettings(stored)).toBe(stored)
  })
})

describe('règles des comptes d’épargne et de placement', () => {
  const livret: Account = { id: 'ldds', bank: 'boursobank', type: 'savings', name: 'LDDS' }
  const pea: Account = { id: 'pea', bank: 'traderepublic', type: 'investment', name: 'PEA' }
  const courant: Account = { id: 'bourso', bank: 'boursobank', type: 'current', name: 'BoursoBank' }

  it('chaque livret ou placement reçoit une règle visible, une fois', () => {
    const base = { ...TEST_SETTINGS, accounts: [livret, pea, courant], rules: [{ id: 'u', categoryId: 'shopping', contains: 'X' }] }
    const next = withAccountRules(base)!
    // Elles rattachent aussi à l'objectif d'épargne du compte.
    expect(next.rules.slice(0, 2)).toEqual([
      { id: 'account-ldds', account: 'ldds', categoryId: SAVINGS, plannedId: 'livret' },
      { id: 'account-pea', account: 'pea', categoryId: INVESTMENT, plannedId: 'dca' },
    ])
    expect(next.rules).toHaveLength(3)
    expect(next.accountRules).toEqual(['ldds', 'pea'])
    // Supprimée ensuite, elle ne revient pas.
    expect(withAccountRules({ ...base, ...next, rules: base.rules })).toBeNull()
  })

  it('classe les opérations du compte, sauf règle plus précise', () => {
    const settings = { ...TEST_SETTINGS, accounts: [livret] }
    const next = withAccountRules(settings)!
    const interest: Settings = {
      ...settings,
      rules: [{ id: 'int', categoryId: 'interest', contains: 'INTERETS', account: 'ldds' }, ...next.rules],
    }
    expect(resolveCategory(tx({ account: 'ldds', amount: -50000 }), interest).categoryId).toBe(SAVINGS)
    expect(resolveCategory(tx({ account: 'ldds', amount: 4000, rawLabel: 'INTERETS 2025' }), interest).categoryId).toBe('interest')
  })

  it('une règle sur ce seul compte déjà créée à la main en tient lieu', () => {
    const mine = { ...TEST_SETTINGS, accounts: [livret], rules: [{ id: 'm', account: 'ldds', categoryId: 'giftsIn' }] }
    expect(withAccountRules(mine)).toEqual({ rules: mine.rules, accountRules: ['ldds'] })
  })
})
