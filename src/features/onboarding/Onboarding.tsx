import { ChevronLeft } from 'lucide-react'
import { useEffect } from 'react'
import { AppLogo } from '@/components/AppLogo'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Toaster } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import { currentStep, needsOnboarding, ONBOARDING_STEPS, type OnboardingStep, stepError } from '@/domain/onboarding'
import { todayIso } from '@/domain/pace'
import { AccountsSection } from '@/features/settings/AccountsSection'
import { BudgetTab } from '@/features/settings/BudgetTab'
import { CategoriesTab } from '@/features/settings/CategoriesTab'
import { OwnerNames } from '@/features/settings/OwnerNames'
import { StartSection } from '@/features/settings/StartSection'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'

const TITLES: Record<OnboardingStep, string> = {
  name: 'Nom',
  accounts: 'Comptes',
  start: 'Départ',
  categories: 'Catégories',
  budget: 'Budget',
}

/** Le démarrage remplace l'application tant qu'il n'est pas terminé (`needsOnboarding`). */
export function OnboardingGate({ children }: { children: React.ReactNode }) {
  const saved = useSettings((s) => s.saved)
  const onboardingStep = useSettings((s) => s.onboardingStep)
  const count = useLedger((s) => s.transactions.length)
  return needsOnboarding({ saved, onboardingStep }, count) ? <Onboarding /> : children
}

/**
 * Les écrans des réglages, l'un après l'autre. Chaque saisie s'enregistre comme ailleurs, et
 * l'étape avec elle : un rechargement, ou un autre appareil, reprend où on en était.
 */
function Onboarding() {
  const settings = useSettings()
  const step = currentStep(settings)
  const index = ONBOARDING_STEPS.indexOf(step)
  const last = index === ONBOARDING_STEPS.length - 1
  const error = stepError(settings, step)

  // Base vierge : le démarrage commence, daté du mois en cours.
  useEffect(() => {
    const state = useSettings.getState()
    if (state.onboardingStep !== undefined) return
    state.setStartMonth(todayIso().slice(0, 7))
    state.setOnboardingStep(ONBOARDING_STEPS[0])
  }, [])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [step])

  const go = (target: OnboardingStep | undefined) => settings.setOnboardingStep(target)

  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col px-4 pt-[calc(var(--safe-top)+1.25rem)] md:px-8">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5 text-sm font-semibold tracking-tight">
          <AppLogo />
          Budgette
          <span className="ml-auto text-xs font-normal text-muted-foreground">
            Étape {index + 1} sur {ONBOARDING_STEPS.length}
          </span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-secondary" aria-hidden>
          <div
            className="h-full rounded-full bg-foreground transition-[width] duration-300"
            style={{ width: `${((index + 1) / ONBOARDING_STEPS.length) * 100}%` }}
          />
        </div>
      </header>

      <main className="flex-1 space-y-6 pt-6 pb-8">
        <h1 className="text-xl font-semibold tracking-tight">{TITLES[step]}</h1>
        {step === 'name' && <OwnerNames />}
        {step === 'accounts' && <AccountsSection />}
        {step === 'start' && <StartSection />}
        {step === 'categories' && <CategoriesTab />}
        {step === 'budget' && <BudgetTab from={settings.startMonth} />}
      </main>

      <footer className="sticky bottom-0 -mx-4 flex items-center gap-3 border-t bg-background/90 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] backdrop-blur md:-mx-8 md:px-8">
        {index > 0 && (
          <Button variant="ghost" onClick={() => go(ONBOARDING_STEPS[index - 1])}>
            <ChevronLeft /> Retour
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{error}</span>
        <Button disabled={error !== null} onClick={() => go(last ? undefined : ONBOARDING_STEPS[index + 1])}>
          {last ? 'Terminer' : 'Continuer'}
        </Button>
      </footer>

      <Toaster />
      <ConfirmDialog />
    </div>
  )
}
