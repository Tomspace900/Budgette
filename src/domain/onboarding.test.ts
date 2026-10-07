import { describe, expect, it } from 'vitest'
import { type Account, newAccountId } from './accounts'
import { ACCOUNT_PRESETS, currentStep, needsOnboarding, nextStep, previousStep, stepError, stepProgress } from './onboarding'

describe('démarrage', () => {
  it("s'affiche sur une base vierge, puis tant qu'il n'est pas terminé", () => {
    expect(needsOnboarding({ saved: false }, 0)).toBe(true)
    expect(needsOnboarding({ saved: true, onboardingStep: 'budget' }, 0)).toBe(true)
    expect(needsOnboarding({ saved: true }, 0)).toBe(false)
  })

  it("ne s'affiche pas sur une base réglée avant lui, même sans réglages enregistrés", () => {
    expect(needsOnboarding({ saved: false }, 12)).toBe(false)
  })

  it("reprend à l'étape enregistrée, ou à la première si elle est inconnue", () => {
    expect(currentStep({ onboardingStep: 'categories' })).toBe('categories')
    expect(currentStep({ onboardingStep: 'summary' })).toBe('name')
    expect(currentStep({})).toBe('name')
  })

  it('demande un nom et au moins un compte', () => {
    expect(stepError({}, 'name')).toBe('Nom manquant')
    expect(stepError({ ownerNames: ['Camille Dupont'] }, 'name')).toBeNull()
    expect(stepError({ accounts: [] }, 'accounts')).toBe('Au moins un compte')
    expect(stepError({ accounts: [{ id: 'tr', bank: 'traderepublic', type: 'current', name: 'TR' }] }, 'accounts')).toBeNull()
    expect(stepError({}, 'goals')).toBeNull()
  })
})

describe('questions', () => {
  const rent = [{ id: 'rent', name: 'Loyer' }]

  it('pose les montants des dépenses prévues seulement s’il y en a', () => {
    expect(nextStep({ planned: rent }, 'planned')).toBe('plannedAmounts')
    expect(nextStep({ planned: [] }, 'planned')).toBe('envelopes')
    expect(previousStep({ planned: [] }, 'envelopes')).toBe('planned')
    expect(previousStep({ planned: rent }, 'envelopes')).toBe('plannedAmounts')
  })

  it('commence au nom et finit sur le budget prêt', () => {
    expect(previousStep({ planned: [] }, 'name')).toBeUndefined()
    expect(nextStep({ planned: [] }, 'start')).toBe('ready')
    expect(nextStep({ planned: [] }, 'ready')).toBeUndefined()
  })

  it('compte les questions posées', () => {
    expect(stepProgress({ planned: [] }, 'name')).toEqual({ index: 0, count: 9 })
    expect(stepProgress({ planned: rent }, 'ready')).toEqual({ index: 9, count: 10 })
  })

  it('les comptes proposés reçoivent les identifiants que l’import reconnaît', () => {
    const accounts = ACCOUNT_PRESETS.flatMap(({ bank, accounts }) => accounts.map((a) => ({ ...a, bank })))
    const ids = accounts.reduce<Account[]>((list, a) => [...list, { ...a, id: newAccountId(a, list.map((x) => x.id)) }], [])
    expect(ids.map((a) => a.id)).toEqual([
      'boursobank:boursobank',
      'boursobank:livret-a',
      'tr',
      'pea',
      'caisseepargne:caisse-d-epargne',
      'caisseepargne:livret-caisse-d-epargne',
    ])
  })
})
