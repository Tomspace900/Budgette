import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, groupRules, isValidRule, matchingRules, resolveCategory, type Rule, ruleCondition, ruleKind, rulesInOrder, type Settings } from './settings'
import type { Transaction } from './types'

const tx = (over: Partial<Transaction>): Transaction => ({
  id: 'x',
  account: 'bourso',
  bookedOn: '2026-03-05',
  date: '2026-03-05',
  budgetMonth: '2026-03',
  amount: -4500,
  kind: 'transfer',
  flow: 'external',
  label: 'MARTIN',
  rawLabel: 'VIR MARTIN',
  isSalary: false,
  ...over,
})
const withRules = (rules: Rule[]): Settings => ({ ...DEFAULT_SETTINGS, rules })
const categoryOf = (t: Transaction, rules: Rule[]) => resolveCategory(t, withRules(rules)).categoryId

describe('conditions d’une règle', () => {
  it('le compte se combine au montant ou au libellé', () => {
    const rules: Rule[] = [{ id: 'cantine', categoryId: 'kids', account: 'ce', amount: -4500 }]
    expect(categoryOf(tx({ account: 'ce' }), rules)).toBe('kids')
    expect(categoryOf(tx({ account: 'ce', amount: -4600 }), rules)).toBe('misc')
    expect(categoryOf(tx({ account: 'bourso' }), rules)).toBe('misc')
    expect(categoryOf(tx({ account: 'ce' }), [{ id: 'c', categoryId: 'health', account: 'ce', contains: 'martin' }])).toBe('health')
  })

  it('un montant seul ou un libellé vide ne désigne rien', () => {
    expect(isValidRule({ categoryId: 'kids', amount: -4500 })).toBe(false)
    expect(isValidRule({ categoryId: 'kids', contains: '  ' })).toBe(false)
    expect(isValidRule({ categoryId: 'kids', account: 'ce' })).toBe(true)
    expect(categoryOf(tx({}), [{ id: 'a', categoryId: 'kids', amount: -4500 }])).toBe('misc')
    expect(categoryOf(tx({}), [{ id: 'a', categoryId: 'kids', contains: '' }])).toBe('misc')
  })
})

describe('ordre des règles', () => {
  it('la plus précise l’emporte, quel que soit l’ordre enregistré', () => {
    const rules: Rule[] = [
      { id: 'large', categoryId: 'shopping', contains: 'MARTIN' },
      { id: 'precise', categoryId: 'housing', contains: 'MARTIN', amount: -80000 },
    ]
    expect(categoryOf(tx({ amount: -80000 }), rules)).toBe('housing')
    expect(categoryOf(tx({ amount: -1200 }), rules)).toBe('shopping')
  })

  it('à précision égale, l’ordre enregistré (la plus récente devant)', () => {
    const rules: Rule[] = [
      { id: 'recente', categoryId: 'outings', contains: 'MART' },
      { id: 'ancienne', categoryId: 'shopping', contains: 'MARTIN' },
    ]
    expect(rulesInOrder(rules).map((r) => r.id)).toEqual(['recente', 'ancienne'])
    expect(categoryOf(tx({}), rules)).toBe('outings')
  })
})

describe('affichage des règles', () => {
  it('nomme le genre d’une règle d’après ses conditions', () => {
    expect(ruleKind({ contains: 'EDF' })).toBe('Libellé')
    expect(ruleKind({ contains: 'EDF', amount: -5000 })).toBe('Libellé et montant')
    expect(ruleKind({ amount: -4500, account: 'ce' })).toBe('Montant et compte')
    expect(ruleKind({ contains: 'X', amount: 1, account: 'ce' })).toBe('Libellé, montant et compte')
    expect(ruleKind({ merchant: 'Café Dupont' })).toBe('Libellé exact')
    expect(ruleKind({ merchant: 'Café Dupont', amount: -350 })).toBe('Libellé exact et montant')
  })

  it('lit la condition sur le libellé selon son mode', () => {
    expect(ruleCondition({ categoryId: 'outings', contains: 'CAFE' })).toBe('« CAFE »')
    expect(ruleCondition({ categoryId: 'outings', merchant: 'Café Dupont' })).toBe('« Café Dupont » exactement')
  })

  it('range les règles par catégorie, dans l’ordre des catégories, puis par genre', () => {
    const rules: Rule[] = [
      { id: 'a', categoryId: 'outings', merchant: 'Café' },
      { id: 'b', categoryId: 'housing', contains: 'EDF', amount: -5000 },
      { id: 'c', categoryId: 'outings', contains: 'BAR' },
      { id: 'd', categoryId: 'housing', contains: 'LOYER' },
    ]
    const groups = groupRules(rules, DEFAULT_SETTINGS.categories)
    expect(groups.map((g) => [g.categoryId, g.count])).toEqual([
      ['housing', 2],
      ['outings', 2],
    ])
    expect(groups[0].kinds.map((k) => [k.kind, k.rules.map((r) => r.id)])).toEqual([
      ['Libellé', ['d']],
      ['Libellé et montant', ['b']],
    ])
    expect(groups[1].kinds.map((k) => k.kind)).toEqual(['Libellé', 'Libellé exact'])
  })
})

describe('règles d’une opération', () => {
  const rules: Rule[] = [
    { id: 'large', categoryId: 'shopping', contains: 'MARTIN' },
    { id: 'precise', categoryId: 'housing', contains: 'MARTIN', amount: -4500 },
    { id: 'autre', categoryId: 'outings', contains: 'CAFE' },
  ]
  const settings: Settings = { ...withRules(rules), planned: [{ id: 'rent', name: 'Loyer' }] }

  it('liste celles qui correspondent, la plus précise d’abord, et dit laquelle classe', () => {
    expect(matchingRules(tx({}), settings).map((m) => [m.rule.id, m.category])).toEqual([
      ['precise', true],
      ['large', false],
    ])
  })

  it('aucune ne classe quand un choix manuel l’emporte', () => {
    const manual = { ...settings, assignments: { x: 'travel' } }
    expect(matchingRules(tx({}), manual).map((m) => m.category)).toEqual([false, false])
  })

  it('signale celle qui rattache à une dépense prévue, même si une autre classe', () => {
    const withPlanned = { ...settings, rules: [...rules, { id: 'loyer', categoryId: 'housing', plannedId: 'rent', contains: 'MART' }] }
    const matches = matchingRules(tx({}), withPlanned)
    expect(matches.find((m) => m.rule.id === 'loyer')).toMatchObject({ category: false, planned: true })
    expect(matches.find((m) => m.rule.id === 'precise')).toMatchObject({ category: true, planned: false })
  })
})

