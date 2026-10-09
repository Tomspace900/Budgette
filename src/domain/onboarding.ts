import type { Account } from './accounts'
import type { PlannedExpense, Settings } from './settings'
import type { Bank } from './types'

/** Questions du démarrage, dans l'ordre : chacune pose sa question au-dessus d'un écran des réglages. */
export const ONBOARDING_STEPS = ['name', 'accounts', 'income', 'planned', 'envelopes', 'goals', 'categories', 'start'] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

/** Étapes enregistrées par une version précédente du démarrage, et la question qui les reprend. */
const FORMER_STEPS: Record<string, OnboardingStep> = { plannedAmounts: 'planned', ready: 'start', budget: 'income' }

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
  if (step === 'accounts' && !settings.accounts?.length) return 'Au moins un compte'
  return null
}
