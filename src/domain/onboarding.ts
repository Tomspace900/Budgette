import type { Settings } from './settings'

/** Étapes du démarrage, dans l'ordre : chacune pose sa question au-dessus d'un écran des réglages. */
export const ONBOARDING_STEPS = ['name', 'banks', 'budget', 'categories', 'start'] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

/** Étapes enregistrées par une version précédente du démarrage, et la question qui les reprend. */
const FORMER_STEPS: Record<string, OnboardingStep> = {
  bank: 'banks',
  accounts: 'banks',
  income: 'budget',
  planned: 'budget',
  plannedAmounts: 'budget',
  envelopes: 'budget',
  goals: 'budget',
  ready: 'start',
}

/** Étape enregistrée (ou celle qui la reprend), sinon la première. */
export function currentStep(settings: Pick<Settings, 'onboardingStep'>): OnboardingStep {
  const saved = settings.onboardingStep
  return ONBOARDING_STEPS.find((s) => s === saved) ?? (saved !== undefined ? FORMER_STEPS[saved] : undefined) ?? ONBOARDING_STEPS[0]
}

/**
 * Le démarrage s'affiche sur une base vierge (aucun réglage enregistré, aucun relevé) et tant
 * qu'il n'est pas terminé. Une base réglée avant lui ne le voit jamais.
 */
export function needsOnboarding(
  settings: Pick<Settings, 'onboardingStep'> & { saved: boolean },
  transactionCount: number,
): boolean {
  return settings.onboardingStep !== undefined || (!settings.saved && transactionCount === 0)
}

/** Ce qui empêche de passer l'étape, ou `null`. */
export function stepError(settings: Pick<Settings, 'ownerNames' | 'accounts'>, step: OnboardingStep): string | null {
  if (step === 'name' && !settings.ownerNames?.length) return 'Nom manquant'
  if (step === 'banks' && !settings.accounts?.length) return 'Au moins une banque'
  return null
}
