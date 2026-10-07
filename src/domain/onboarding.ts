import type { Account } from './accounts'
import type { PlannedExpense, Settings } from './settings'
import type { Bank } from './types'

/** Questions du démarrage, dans l'ordre. */
export const ONBOARDING_STEPS = [
  'name',
  'accounts',
  'income',
  'planned',
  'plannedAmounts',
  'envelopes',
  'goals',
  'categories',
  'start',
  'ready',
] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

/** Comptes proposés, par banque : ceux que les relevés de chaque banque décrivent. */
export const ACCOUNT_PRESETS: { bank: Bank; accounts: Pick<Account, 'type' | 'name'>[] }[] = [
  {
    bank: 'boursobank',
    accounts: [
      { type: 'current', name: 'BoursoBank' },
      { type: 'savings', name: 'Livret A' },
    ],
  },
  {
    bank: 'traderepublic',
    accounts: [
      { type: 'current', name: 'Trade Republic' },
      { type: 'investment', name: 'PEA' },
    ],
  },
  {
    bank: 'caisseepargne',
    accounts: [
      { type: 'current', name: "Caisse d'Épargne" },
      { type: 'savings', name: "Livret Caisse d'Épargne" },
    ],
  },
]

/** Dépenses prévues proposées, avec leur périodicité habituelle. */
export const PLANNED_PRESETS: Required<Pick<PlannedExpense, 'name' | 'period'>>[] = [
  { name: 'Loyer', period: 'monthly' },
  { name: 'Énergie', period: 'monthly' },
  { name: 'Internet', period: 'monthly' },
  { name: 'Mobile', period: 'monthly' },
  { name: 'Crédit', period: 'monthly' },
  { name: 'Transports', period: 'monthly' },
  { name: 'Abonnements', period: 'monthly' },
  { name: 'Assurance habitation', period: 'yearly' },
  { name: 'Impôts', period: 'yearly' },
]

/** Étape enregistrée, ou la première si elle n'est pas connue. */
export function currentStep(settings: Pick<Settings, 'onboardingStep'>): OnboardingStep {
  return ONBOARDING_STEPS.find((s) => s === settings.onboardingStep) ?? ONBOARDING_STEPS[0]
}

/** Étapes à poser : les montants des dépenses prévues seulement s'il y en a. */
function stepsFor(settings: Pick<Settings, 'planned'>): OnboardingStep[] {
  return ONBOARDING_STEPS.filter((s) => s !== 'plannedAmounts' || settings.planned.length > 0)
}

/** Étape suivante, ou `undefined` après la dernière. */
export function nextStep(settings: Pick<Settings, 'planned'>, step: OnboardingStep): OnboardingStep | undefined {
  const steps = stepsFor(settings)
  return steps[steps.indexOf(step) + 1]
}

/** Étape précédente, ou `undefined` avant la première. */
export function previousStep(settings: Pick<Settings, 'planned'>, step: OnboardingStep): OnboardingStep | undefined {
  const steps = stepsFor(settings)
  const index = steps.indexOf(step)
  return index > 0 ? steps[index - 1] : undefined
}

/** Rang de l'étape (à partir de 0) et nombre d'étapes à poser, pour la progression. */
export function stepProgress(settings: Pick<Settings, 'planned'>, step: OnboardingStep): { index: number; count: number } {
  const steps = stepsFor(settings)
  return { index: Math.max(0, steps.indexOf(step)), count: steps.length }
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
