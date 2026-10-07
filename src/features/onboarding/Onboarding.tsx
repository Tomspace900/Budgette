import { ChevronLeft } from 'lucide-react'
import { useEffect } from 'react'
import { AppLogo } from '@/components/AppLogo'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Toaster } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import {
  currentStep,
  needsOnboarding,
  nextStep,
  ONBOARDING_STEPS,
  type OnboardingStep,
  previousStep,
  stepError,
  stepProgress,
} from '@/domain/onboarding'
import { todayIso } from '@/domain/pace'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { AccountsQuestion } from './AccountsQuestion'
import { EnvelopesQuestion, GoalsQuestion, IncomeQuestion, PlannedAmountsQuestion, PlannedQuestion } from './BudgetQuestions'
import { CategoriesQuestion, ReadyQuestion, StartQuestion } from './FinalQuestions'
import { NameQuestion } from './NameQuestion'

/** La question de chaque étape, et au plus une phrase pour dire à quoi sert la réponse. */
const QUESTIONS: Record<OnboardingStep, { title: string; hint?: string }> = {
  name: {
    title: 'Comment tes banques écrivent-elles ton nom ?',
    hint: 'Un virement qui porte ton nom va d’un de tes comptes à un autre : il ne compte ni en dépense ni en revenu.',
  },
  accounts: { title: 'Quels comptes as-tu ?', hint: 'Coche ceux dont tu importeras les relevés.' },
  income: {
    title: 'Combien gagnes-tu par mois ?',
    hint: 'Ton salaire net. Versé à partir du 25, il finance le mois suivant.',
  },
  planned: {
    title: 'Quelles dépenses reviennent chaque mois ou chaque année ?',
    hint: 'Elles sont prévues à part, hors du budget du quotidien.',
  },
  plannedAmounts: { title: 'Combien pour chacune ?', hint: 'Une dépense annuelle compte pour un douzième chaque mois.' },
  envelopes: {
    title: 'Combien veux-tu pour le quotidien ?',
    hint: 'Courses, sorties, shopping : tout ce qui n’est pas prévu.',
  },
  goals: { title: 'Combien veux-tu mettre de côté chaque mois ?' },
  categories: { title: 'Quelles catégories gardes-tu ?', hint: 'Chaque dépense va dans une enveloppe du quotidien.' },
  start: { title: 'À partir de quel mois suis-tu ce budget ?', hint: 'Les mois d’avant servent de rodage.' },
  ready: { title: 'Ton budget est prêt', hint: 'Il reste à importer tes relevés. Tout se modifie ensuite dans les réglages.' },
}

/** Le démarrage remplace l'application tant qu'il n'est pas terminé (`needsOnboarding`). */
export function OnboardingGate({ children }: { children: React.ReactNode }) {
  const saved = useSettings((s) => s.saved)
  const onboardingStep = useSettings((s) => s.onboardingStep)
  const count = useLedger((s) => s.transactions.length)
  return needsOnboarding({ saved, onboardingStep }, count) ? <Onboarding /> : children
}

/**
 * Une question par écran. Chaque réponse s'enregistre aussitôt, l'étape avec elle : un
 * rechargement, ou un autre appareil, reprend où on en était.
 */
function Onboarding() {
  const settings = useSettings()
  const step = currentStep(settings)
  const { index, count } = stepProgress(settings, step)
  const previous = previousStep(settings, step)
  const next = nextStep(settings, step)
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

  const goNext = () => {
    if (error === null) settings.setOnboardingStep(next)
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-4 pt-[calc(var(--safe-top)+1.25rem)] md:px-8">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5 text-sm font-semibold tracking-tight">
          <AppLogo />
          Budgette
          <span className="ml-auto text-xs font-normal text-muted-foreground">
            {next ? `Question ${index + 1} sur ${count - 1}` : 'Terminé'}
          </span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-secondary" aria-hidden>
          <div
            className="h-full rounded-full bg-foreground transition-[width] duration-300"
            style={{ width: `${((index + 1) / count) * 100}%` }}
          />
        </div>
      </header>

      <main key={step} className="flex-1 animate-in pt-8 pb-8 duration-300 fade-in slide-in-from-right-4">
        <h1 className="text-2xl leading-tight font-semibold tracking-tight text-balance">{question.title}</h1>
        {question.hint && <p className="mt-2 text-sm text-muted-foreground">{question.hint}</p>}
        <div className="mt-6">
          {step === 'name' && <NameQuestion onNext={goNext} />}
          {step === 'accounts' && <AccountsQuestion />}
          {step === 'income' && <IncomeQuestion />}
          {step === 'planned' && <PlannedQuestion />}
          {step === 'plannedAmounts' && <PlannedAmountsQuestion />}
          {step === 'envelopes' && <EnvelopesQuestion />}
          {step === 'goals' && <GoalsQuestion />}
          {step === 'categories' && <CategoriesQuestion />}
          {step === 'start' && <StartQuestion />}
          {step === 'ready' && <ReadyQuestion />}
        </div>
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
