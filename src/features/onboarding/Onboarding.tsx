import { ChevronLeft } from 'lucide-react'
import { useEffect } from 'react'
import { AppLogo } from '@/components/AppLogo'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Toaster } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import { currentStep, needsOnboarding, ONBOARDING_STEPS, type OnboardingStep, stepError } from '@/domain/onboarding'
import { todayIso } from '@/domain/pace'
import { AccountsSection } from '@/features/settings/AccountsSection'
import { type BudgetSection, BudgetTab } from '@/features/settings/BudgetTab'
import { CategoriesTab } from '@/features/settings/CategoriesTab'
import { OwnerNames } from '@/features/settings/OwnerNames'
import { StartSection } from '@/features/settings/StartSection'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { AccountSuggestions, CategorySuggestions, PlannedSuggestions, StartSuggestions } from './Suggestions'

/** La question de chaque étape, et au plus une phrase pour dire à quoi sert la réponse. */
const QUESTIONS: Record<OnboardingStep, { title: string; hint: string }> = {
  name: {
    title: 'Comment tes banques écrivent-elles ton nom ?',
    hint: 'Un virement qui porte ton nom va d’un de tes comptes à un autre : il ne compte ni en dépense ni en revenu.',
  },
  accounts: { title: 'Quels comptes suis-tu ?', hint: 'Coche ceux dont tu importeras les relevés, puis renomme-les si besoin.' },
  income: { title: 'Combien gagnes-tu par mois ?', hint: 'Ton salaire net : versé à partir du 25, il finance le mois suivant.' },
  planned: {
    title: 'Quelles dépenses reviennent chaque mois ou chaque année ?',
    hint: 'Coche celles qui te concernent, puis touche-en une pour son montant.',
  },
  envelopes: { title: 'Combien veux-tu pour le quotidien ?', hint: 'Courses, sorties, shopping : tout ce qui n’est pas prévu à part.' },
  goals: { title: 'Combien veux-tu mettre de côté chaque mois ?', hint: 'Ce qui reste une fois tout prévu, c’est ta marge.' },
  categories: {
    title: 'Quelles catégories gardes-tu ?',
    hint: 'Retire celles qui ne te servent pas ; chaque dépense va dans une enveloppe.',
  },
  start: {
    title: 'À partir de quand suis-tu ce budget ?',
    hint: 'Les mois d’avant servent de rodage, et le matelas reste intact sur tes livrets.',
  },
}

/** Le démarrage remplace l'application tant qu'il n'est pas terminé (`needsOnboarding`). */
export function OnboardingGate({ children }: { children: React.ReactNode }) {
  const saved = useSettings((s) => s.saved)
  const onboardingStep = useSettings((s) => s.onboardingStep)
  const count = useLedger((s) => s.transactions.length)
  return needsOnboarding({ saved, onboardingStep }, count) ? <Onboarding /> : children
}

/**
 * Une question par écran, des suggestions qu'un appui ajoute, puis l'écran des réglages pour
 * corriger. Chaque réponse s'enregistre aussitôt, l'étape avec elle : un rechargement, ou un autre
 * appareil, reprend où on en était.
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

  // Après la dernière question, l'étape s'efface : l'application s'ouvre sur l'import.
  const goNext = () => {
    if (error === null) settings.setOnboardingStep(next)
  }
  const budget = (sections: BudgetSection[]) => <BudgetTab from={settings.startMonth} sections={sections} />

  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col px-4 pt-[calc(var(--safe-top)+1.25rem)] md:px-8">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5 text-sm font-semibold tracking-tight">
          <AppLogo />
          Budgette
          <span className="ml-auto text-xs font-normal text-muted-foreground">
            Question {index + 1} sur {ONBOARDING_STEPS.length}
          </span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-secondary" aria-hidden>
          <div
            className="h-full rounded-full bg-foreground transition-[width] duration-300"
            style={{ width: `${((index + 1) / ONBOARDING_STEPS.length) * 100}%` }}
          />
        </div>
      </header>

      <main key={step} className="flex-1 animate-in space-y-6 pt-8 pb-8 duration-300 fade-in slide-in-from-right-4">
        <div>
          <h1 className="text-2xl leading-tight font-semibold tracking-tight text-balance">{question.title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{question.hint}</p>
        </div>
        {step === 'name' && <OwnerNames />}
        {step === 'accounts' && (
          <>
            <AccountSuggestions />
            <AccountsSection />
          </>
        )}
        {step === 'income' && budget(['incomes'])}
        {step === 'planned' && (
          <>
            <PlannedSuggestions />
            {budget(['planned'])}
          </>
        )}
        {step === 'envelopes' && budget(['envelopes'])}
        {step === 'goals' && budget(['goals', 'cushion'])}
        {step === 'categories' && (
          <>
            <CategorySuggestions />
            <CategoriesTab />
          </>
        )}
        {step === 'start' && (
          <>
            <StartSuggestions />
            <StartSection />
          </>
        )}
      </main>

      <footer className="sticky bottom-0 -mx-4 flex items-center gap-3 border-t bg-background/90 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] backdrop-blur md:-mx-8 md:px-8">
        {previous && (
          <Button variant="ghost" onClick={() => settings.setOnboardingStep(previous)}>
            <ChevronLeft /> Retour
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{error}</span>
        <Button size="lg" disabled={error !== null} onClick={goNext}>
          {next ? 'Suivant' : 'Importer mes relevés'}
        </Button>
      </footer>

      <Toaster />
      <ConfirmDialog />
    </div>
  )
}
