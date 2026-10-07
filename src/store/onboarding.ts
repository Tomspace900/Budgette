import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { initialDraft, ONBOARDING_STEPS, type OnboardingDraft, type OnboardingStep } from '@/domain/onboarding'
import { todayIso } from '@/domain/pace'

interface OnboardingState {
  step: OnboardingStep
  draft: OnboardingDraft
  setStep: (step: OnboardingStep) => void
  update: (change: (draft: OnboardingDraft) => OnboardingDraft) => void
  /** Brouillon effacé une fois les réglages enregistrés. */
  clear: () => void
}

const fresh = () => ({ step: ONBOARDING_STEPS[0], draft: initialDraft(todayIso().slice(0, 7)) })

// Le brouillon du démarrage, propre à cet appareil : un rechargement le retrouve, rien n'est
// écrit sur le serveur avant la fin.
export const useOnboarding = create<OnboardingState>()(
  persist(
    (set) => ({
      ...fresh(),
      setStep: (step) => set({ step }),
      update: (change) => set(({ draft }) => ({ draft: change(draft) })),
      clear: () => set(fresh()),
    }),
    { name: 'budgette-onboarding', version: 1 },
  ),
)
