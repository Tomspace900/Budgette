import { describe, expect, it } from 'vitest'
import { currentStep, needsOnboarding, stepError } from './onboarding'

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
    expect(currentStep({ onboardingStep: 'plannedAmounts' })).toBe('budget')
    expect(currentStep({ onboardingStep: 'goals' })).toBe('budget')
    expect(currentStep({ onboardingStep: 'ready' })).toBe('start')
  })

  it('demande un nom et au moins une banque', () => {
    expect(stepError({}, 'name')).toBe('Nom manquant')
    expect(stepError({ ownerNames: ['Camille Dupont'] }, 'name')).toBeNull()
    expect(stepError({ accounts: [] }, 'banks')).toBe('Au moins une banque')
    expect(stepError({ accounts: [{ id: 'tr', bank: 'traderepublic', type: 'current', name: 'TR' }] }, 'banks')).toBeNull()
    expect(stepError({}, 'budget')).toBeNull()
  })

  it('reprend les étapes banque et comptes, réunies en une', () => {
    expect(currentStep({ onboardingStep: 'bank' })).toBe('banks')
    expect(currentStep({ onboardingStep: 'accounts' })).toBe('banks')
  })
})
