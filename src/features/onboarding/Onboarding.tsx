import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect } from 'react'
import { AccountPromptDialog } from '@/components/AccountPromptDialog'
import { AppLogo } from '@/components/AppLogo'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Toaster } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import { currentStep, needsOnboarding, ONBOARDING_STEPS, type OnboardingStep, stepError } from '@/domain/onboarding'
import { todayIso } from '@/domain/pace'
import { AccountsSection } from '@/features/settings/AccountsSection'
import { BankSection } from '@/features/settings/BankSection'
import { BudgetTab } from '@/features/settings/BudgetTab'
import { CategoriesTab } from '@/features/settings/CategoriesTab'
import { OwnerNames } from '@/features/settings/OwnerNames'
import { StartSection } from '@/features/settings/StartSection'
import { isDemo } from '@/lib/convex'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'

/** La question de chaque étape, et quelques mots sur ce qu'elle règle. */
const QUESTIONS: Record<OnboardingStep, { title: string; hint: string }> = {
  name: { title: 'Comment tes banques écrivent-elles ton nom ?', hint: 'Pour reconnaître tes virements entre tes comptes.' },
  bank: { title: 'Relies-tu ta banque ?', hint: 'Ses opérations arrivent alors seules ; sinon, par relevés CSV.' },
  accounts: { title: 'Quels comptes suis-tu ?', hint: 'Ceux de tes banques reliées, et ceux dont tu importeras les relevés.' },
  budget: { title: 'Quel est ton budget chaque mois ?', hint: 'Revenus, dépenses prévues, quotidien et épargne.' },
  categories: { title: 'Quelles catégories gardes-tu ?', hint: 'Et dans quelle enveloppe va chaque dépense.' },
  start: { title: 'À partir de quand suis-tu ce budget ?', hint: 'Et quel matelas gardes-tu sur tes livrets.' },
}

/** Le démarrage remplace l'application tant qu'il n'est pas terminé (`needsOnboarding`). */
export function OnboardingGate({ children }: { children: React.ReactNode }) {
  const saved = useSettings((s) => s.saved)
  const onboardingStep = useSettings((s) => s.onboardingStep)
  const count = useLedger((s) => s.transactions.length)
  return needsOnboarding({ saved, onboardingStep }, count) ? <Onboarding /> : children
}

/**
 * Les écrans des réglages, l'un après l'autre, chacun sous sa question. Chaque saisie
 * s'enregistre comme ailleurs, l'étape avec elle : un rechargement, ou un autre appareil, reprend
 * où on en était.
 */
function Onboarding() {
  const settings = useSettings()
  const step = currentStep(settings)
  const index = ONBOARDING_STEPS.indexOf(step)
  const previous = ONBOARDING_STEPS[index - 1]
  const next = ONBOARDING_STEPS[index + 1]
  const error = stepError(settings, step)
  const question = QUESTIONS[step]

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

  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col px-4 pt-[calc(var(--safe-top)+1.25rem)] md:px-8">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5 text-sm font-semibold tracking-tight">
          <AppLogo />
          Budgette
          <span className="ml-auto text-xs font-normal text-muted-foreground">
            {index + 1} sur {ONBOARDING_STEPS.length}
          </span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-secondary" aria-hidden>
          <div
            className="h-full rounded-full bg-foreground transition-[width] duration-300"
            style={{ width: `${((index + 1) / ONBOARDING_STEPS.length) * 100}%` }}
          />
        </div>
      </header>

      <main key={step} className="flex-1 animate-in space-y-6 pt-8 pb-8 duration-300 fade-in">
        <div>
          <h1 className="text-2xl leading-tight font-semibold tracking-tight text-balance">{question.title}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{question.hint}</p>
        </div>
        {step === 'name' && <OwnerNames />}
        {/* La banque renvoie sur cette étape, enregistrée : son retour y est traité. */}
        {step === 'bank' && !isDemo && <BankSection />}
        {step === 'accounts' && <AccountsSection />}
        {step === 'budget' && <BudgetTab from={settings.startMonth} />}
        {step === 'categories' && <CategoriesTab />}
        {step === 'start' && <StartSection />}
      </main>

      <footer className="sticky bottom-0 -mx-4 space-y-2 border-t bg-background/90 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] backdrop-blur md:-mx-8 md:px-8">
        {error && <p className="text-center text-xs text-muted-foreground">{error}</p>}
        <div className="flex gap-3">
          {previous && (
            <Button variant="secondary" className="h-12 flex-1 text-base" onClick={() => settings.setOnboardingStep(previous)}>
              <ChevronLeft /> Retour
            </Button>
          )}
          {/* Après la dernière étape, l'étape s'efface : l'application s'ouvre sur l'import. */}
          <Button className="h-12 flex-[2] text-base" disabled={error !== null} onClick={() => settings.setOnboardingStep(next)}>
            {next ? 'Suivant' : 'Importer mes relevés'}
            {next && <ChevronRight />}
          </Button>
        </div>
      </footer>

      <Toaster />
      <ConfirmDialog />
      {/* Comptes de la banque reliée qui ne se retrouvent pas d'eux-mêmes. */}
      <AccountPromptDialog />
    </div>
  )
}
