import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { formatPeriod, formatShortMonth, shiftMonth } from '@/domain/budgetMonth'
import { type BudgetPeriod, budgetPeriods, budgetToCopy, type Settings } from '@/domain/settings'
import { changeWithUndo, useSettings } from '@/store/settings'
import { Field, Section } from './parts'

/** Valeur du choix « budget vierge » dans la liste des budgets à reprendre. */
const BLANK = 'blank'

/**
 * Mois où un budget peut commencer : ceux des relevés et les douze prochains, sauf ceux où un
 * budget commence déjà ; pour un budget existant, son mois de départ en plus.
 */
function freeMonths(settings: Settings, current: string, dataMonths: string[], own?: string): string[] {
  const ahead = Array.from({ length: 13 }, (_, i) => shiftMonth(current, i))
  const starts = new Set(settings.targetHistory.map((h) => h.from))
  return [...new Set([...dataMonths, ...ahead])]
    .filter((m) => !starts.has(m))
    .concat(own ?? [])
    .sort()
    .reverse()
}

/**
 * Nouveau budget : son premier mois, et le budget dont il reprend montants et lignes (par défaut
 * celui qu'il coupe), ou vierge.
 */
export function NewBudgetPanel({
  open,
  onClose,
  current,
  dataMonths,
  onAdded,
}: {
  open: boolean
  onClose: () => void
  /** Mois en cours. */
  current: string
  dataMonths: string[]
  onAdded: (from: string) => void
}) {
  return (
    <Panel open={open} onClose={onClose} title="Nouveau budget">
      {/* Remonté à chaque ouverture : le formulaire repart des choix par défaut. */}
      {open && <NewBudgetForm current={current} dataMonths={dataMonths} onAdded={onAdded} />}
    </Panel>
  )
}

function NewBudgetForm({
  current,
  dataMonths,
  onAdded,
}: {
  current: string
  dataMonths: string[]
  onAdded: (from: string) => void
}) {
  const settings = useSettings()
  const periods = budgetPeriods(settings)
  const months = freeMonths(settings, current, dataMonths)
  const [from, setFrom] = useState(months.includes(current) ? current : (months.find((m) => m > current) ?? months[0]))
  // Choix fait à la main ; sinon, le budget coupé par le mois choisi.
  const [picked, setPicked] = useState<string>()
  // Vierge seulement après le premier budget : avant, il n'en serait pas un.
  const blankAllowed = from !== undefined && periods.length > 0 && from > periods[0].from
  const fallback = from === undefined ? undefined : budgetToCopy(settings, from)?.from
  const copy = picked === BLANK && !blankAllowed ? fallback : (picked ?? fallback)
  const options = [
    ...[...periods].reverse().map((p) => ({ value: p.from, label: formatPeriod(p.from, p.to, true) })),
    ...(blankAllowed ? [{ value: BLANK, label: 'Budget vierge' }] : []),
  ]

  return (
    <div className="space-y-4 p-4">
      <Field label="Premier mois">
        <Picker
          label="Premier mois du nouveau budget"
          value={from ?? ''}
          onChange={setFrom}
          options={months.map((m) => ({ value: m, label: formatShortMonth(m) }))}
          className="w-full"
        />
      </Field>
      <Field label="Reprend">
        <Picker
          label="Budget repris"
          value={copy ?? ''}
          onChange={setPicked}
          options={options}
          className="w-full"
        />
      </Field>
      <Button
        type="button"
        className="w-full"
        disabled={from === undefined || copy === undefined}
        onClick={() => {
          if (from === undefined || copy === undefined) return
          useSettings.getState().addBudget(from, copy === BLANK ? null : copy)
          onAdded(from)
        }}
      >
        Ajouter
      </Button>
    </div>
  )
}

/**
 * Le budget affiché : son mois de départ, qui se change sur place (ses voisins s'ajustent), et sa
 * suppression, sauf pour le budget en cours.
 */
export function BudgetPeriodSection({
  period,
  running,
  current,
  dataMonths,
  onMoved,
  onRemoved,
}: {
  period: BudgetPeriod
  running: boolean
  current: string
  dataMonths: string[]
  onMoved: (to: string) => void
  onRemoved: () => void
}) {
  const settings = useSettings()
  const label = formatPeriod(period.from, period.to)
  return (
    <Section title="Période">
      <div className="flex min-h-12 items-center gap-2 px-3 py-2 text-sm">
        <span className="min-w-0 flex-1">Premier mois</span>
        <Picker
          label={`Premier mois de « ${label} »`}
          size="sm"
          value={period.from}
          onChange={(to) => {
            useSettings.getState().moveBudget(period.from, to)
            onMoved(to)
          }}
          options={freeMonths(settings, current, dataMonths, period.from).map((m) => ({
            value: m,
            label: formatShortMonth(m),
          }))}
          className="shrink-0"
        />
      </div>
      {!running && (
        <button
          type="button"
          onClick={() => {
            changeWithUndo(`« ${label} » supprimé`, () => useSettings.getState().removeBudget(period.from))
            onRemoved()
          }}
          className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left text-sm text-loss transition-colors hover:bg-accent active:bg-accent"
        >
          <Trash2 className="size-4" aria-hidden />
          Supprimer ce budget
        </button>
      )}
    </Section>
  )
}
