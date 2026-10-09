import { describe, expect, it } from 'vitest'
import { type Account, newAccountId } from './accounts'
import { ACCOUNT_PRESETS, currentStep, needsOnboarding, stepError } from './onboarding'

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

  it("reprend une étape d'une version précédente à la question équivalente", () => {
    expect(currentStep({ onboardingStep: 'plannedAmounts' })).toBe('planned')
    expect(currentStep({ onboardingStep: 'ready' })).toBe('start')
    expect(currentStep({ onboardingStep: 'budget' })).toBe('income')
  })

  it('demande un nom et au moins un compte', () => {
    expect(stepError({}, 'name')).toBe('Nom manquant')
    expect(stepError({ ownerNames: ['Camille Dupont'] }, 'name')).toBeNull()
    expect(stepError({ accounts: [] }, 'accounts')).toBe('Au moins un compte')
    expect(stepError({ accounts: [{ id: 'tr', bank: 'traderepublic', type: 'current', name: 'TR' }] }, 'accounts')).toBeNull()
    expect(stepError({}, 'goals')).toBeNull()
  })
})

describe('suggestions', () => {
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
