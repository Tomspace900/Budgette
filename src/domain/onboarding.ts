import type { Settings } from './settings'

/** Étapes du démarrage : chacune est un écran des réglages. */
export const ONBOARDING_STEPS = ['name', 'accounts', 'start', 'categories', 'budget'] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

/** Étape enregistrée, ou la première si elle n'est pas connue. */
export function currentStep(settings: Pick<Settings, 'onboardingStep'>): OnboardingStep {
  return ONBOARDING_STEPS.find((s) => s === settings.onboardingStep) ?? ONBOARDING_STEPS[0]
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
  if (step === 'accounts' && !settings.accounts?.length) return 'Au moins un compte'
  return null
}
