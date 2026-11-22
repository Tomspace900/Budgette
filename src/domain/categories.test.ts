import { describe, expect, it } from 'vitest'
import type { Account } from './accounts'
import {
  DEFAULT_SETTINGS,
  INTERNAL,
  INVESTMENT,
  isRequiredCategory,
  OTHER_INCOME,
  NOT_PLANNED,
  resolveCategory,
  SALARY,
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

  it('classe les enseignes reconnues après les règles et avant le repli, en respectant les catégories présentes et la nature', () => {
    const crf = tx({ kind: 'card', label: 'CARREFOUR MARKET PARIS', rawLabel: 'CARTE 10/09/26 CARREFOUR MARKET PARIS' })
    expect(resolveCategory(crf, DEFAULT_SETTINGS)).toEqual({
      categoryId: 'daily',
      source: 'merchant',
      merchantId: 'carrefour-market',
    })
    // Une règle passe avant le catalogue, un choix manuel passe avant tout.
    const withRule: Settings = { ...DEFAULT_SETTINGS, rules: [{ id: 'r1', categoryId: 'shopping', contains: 'CARREFOUR' }] }
    expect(resolveCategory(crf, withRule)).toMatchObject({ categoryId: 'shopping', source: 'rule', ruleId: 'r1' })
    expect(resolveCategory(crf, { ...withRule, assignments: { x: 'outings' } })).toMatchObject({
      categoryId: 'outings',
      source: 'manual',
    })
    // Catégorie renommée : l'identifiant est conservé, le classement tient.
    const renamed: Settings = {
      ...DEFAULT_SETTINGS,
      categories: DEFAULT_SETTINGS.categories.map((c) => (c.id === 'daily' ? { ...c, name: 'Supermarché' } : c)),
    }
    expect(resolveCategory(crf, renamed)).toMatchObject({ categoryId: 'daily', source: 'merchant' })
    // Catégorie supprimée : repli propre sur Divers.
    const deleted: Settings = {
      ...DEFAULT_SETTINGS,
      categories: DEFAULT_SETTINGS.categories.filter((c) => c.id !== 'daily'),
    }
    expect(resolveCategory(crf, deleted)).toMatchObject({ categoryId: 'misc', source: 'default' })
    // Multi-catégories (Amazon) : pas de categoryId dans le catalogue → repli.
    const amazon = tx({ kind: 'card', label: 'AMZN Mktp FR', rawLabel: 'CARTE AMZN Mktp FR' })
    expect(resolveCategory(amazon, DEFAULT_SETTINGS)).toMatchObject({ categoryId: 'misc', source: 'default' })
    // Cohérence de nature : un revenu (CAF) ne s'applique qu'aux montants positifs.
    const cafPlus = tx({ kind: 'transfer', amount: 15000, label: 'CAF DE PARIS', rawLabel: 'VIR SEPA CAF DE PARIS' })
    const cafMinus = tx({ kind: 'transfer', amount: -15000, label: 'CAF DE PARIS', rawLabel: 'VIR SEPA CAF DE PARIS' })
    expect(resolveCategory(cafPlus, DEFAULT_SETTINGS)).toMatchObject({ categoryId: 'benefits', source: 'merchant', merchantId: 'caf' })
    expect(resolveCategory(cafMinus, DEFAULT_SETTINGS)).toMatchObject({ categoryId: 'misc', source: 'default' })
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
