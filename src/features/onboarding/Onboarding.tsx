import { ChevronLeft } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AppLogo } from '@/components/AppLogo'
import { Loader } from '@/components/Loader'
import { MoneyInput } from '@/components/MoneyInput'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { formatMonth, shiftMonth } from '@/domain/budgetMonth'
import { buildSettings, ONBOARDING_STEPS, type OnboardingStep, stepError } from '@/domain/onboarding'
import { todayIso } from '@/domain/pace'
import { Field } from '@/features/settings/parts'
import { useLedger } from '@/store/ledger'
import { useOnboarding } from '@/store/onboarding'
import { completeOnboarding, useSettings } from '@/store/settings'
import { AccountsStep } from './AccountsStep'
import { BudgetStep } from './BudgetStep'
import { CategoriesStep } from './CategoriesStep'
import { TextInput } from './parts'
import { SummaryStep } from './SummaryStep'

const TITLES: Record<OnboardingStep, string> = {
  name: 'Nom',
  accounts: 'Comptes',
  categories: 'Catégories',
  budget: 'Budget',
  start: 'Départ',
  summary: 'Récapitulatif',
}

/**
 * Base vierge (aucun réglage enregistré, aucun relevé) : le démarrage remplace l'application
 * jusqu'à ce que ses réglages soient écrits.
 */
export function OnboardingGate({ children }: { children: React.ReactNode }) {
  const saved = useSettings((s) => s.saved)
  const empty = useLedger((s) => s.transactions.length === 0)
  return !saved && empty ? <Onboarding /> : children
}

function Onboarding() {
  const step = useOnboarding((s) => s.step)
  const draft = useOnboarding((s) => s.draft)
  const setStep = useOnboarding((s) => s.setStep)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const index = ONBOARDING_STEPS.indexOf(step)
  const last = index === ONBOARDING_STEPS.length - 1
  const error = stepError(draft, step)

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [step])

  const finish = async () => {
    setSaving(true)
    setFailed(false)
    try {
      await completeOnboarding(buildSettings(draft))
      useOnboarding.getState().clear()
    } catch (e) {
      console.error('Démarrage :', e)
      setFailed(true)
      setSaving(false)
    }
  }
  const next = () => {
    if (error || saving) return
    if (last) void finish()
    else setStep(ONBOARDING_STEPS[index + 1])
  }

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

      <main className="flex-1 pt-6 pb-8">
        <h1 className="mb-4 text-xl font-semibold tracking-tight">{TITLES[step]}</h1>
        {step === 'name' && <NameStep onSubmit={next} />}
        {step === 'accounts' && <AccountsStep />}
        {step === 'categories' && <CategoriesStep />}
        {step === 'budget' && <BudgetStep />}
        {step === 'start' && <StartStep />}
        {step === 'summary' && <SummaryStep />}
      </main>

      <footer className="sticky bottom-0 -mx-4 flex items-center gap-3 border-t bg-background/90 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] backdrop-blur md:-mx-8 md:px-8">
        {index > 0 && (
          <Button variant="ghost" disabled={saving} onClick={() => setStep(ONBOARDING_STEPS[index - 1])}>
            <ChevronLeft /> Retour
          </Button>
        )}
        <span role={failed ? 'alert' : undefined} className={failed ? 'ml-auto text-xs text-loss' : 'ml-auto text-xs text-muted-foreground'}>
          {failed ? "Les réglages n'ont pas pu être enregistrés." : error}
        </span>
        <Button disabled={!!error || saving} onClick={next}>
          {saving && <Loader />}
          {last ? 'Créer le budget' : 'Continuer'}
        </Button>
      </footer>
    </div>
  )
}

function NameStep({ onSubmit }: { onSubmit: () => void }) {
  const name = useOnboarding((s) => s.draft.name)
  const update = useOnboarding((s) => s.update)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      <Field label="Nom sur les relevés">
        <TextInput
          label="Nom sur les relevés"
          placeholder="Camille Dupont"
          value={name}
          autoFocus
          onChange={(value) => update((d) => ({ ...d, name: value }))}
          className="h-10 w-full text-base"
        />
      </Field>
    </form>
  )
}

function StartStep() {
  const draft = useOnboarding((s) => s.draft)
  const update = useOnboarding((s) => s.update)
  const current = todayIso().slice(0, 7)
  // De l'an dernier aux deux mois à venir, du plus récent au plus ancien.
  const months = Array.from({ length: 15 }, (_, i) => shiftMonth(current, 2 - i))
  return (
    <div className="space-y-5">
      <Field label="Mois de départ">
        <Picker
          label="Mois de départ"
          value={draft.startMonth}
          onChange={(startMonth) => update((d) => ({ ...d, startMonth }))}
          options={months.map((m) => ({ value: m, label: formatMonth(m) }))}
          className="h-10 w-56"
        />
      </Field>
      <Field label="Matelas d'urgence">
        <MoneyInput
          label="Matelas d'urgence"
          value={draft.livretFloor}
          onChange={(livretFloor) => update((d) => ({ ...d, livretFloor }))}
          className="h-10 w-40 text-base"
        />
      </Field>
    </div>
  )
}
