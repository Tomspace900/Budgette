import { CalendarDays, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { formatMonth, formatPeriod, formatShortMonth, shiftMonth } from '@/domain/budgetMonth'
import { type BudgetPeriod, budgetPeriods, budgetToCopy, cushionTarget, periodAt } from '@/domain/settings'
import { changeWithUndo, useSettings } from '@/store/settings'
import { AddRow } from './parts'

/**
 * Les budgets, du plus récent au plus ancien. Un appui en ouvre un dans l'onglet ; son mois de
 * départ se change sur place, et la liste se réordonne. « Nouveau budget » en place un à partir
 * d'un mois, aux montants de celui qu'il coupe.
 */
export function BudgetsPanel({
  open,
  onClose,
  current,
  dataMonths,
  shown,
  onShow,
}: {
  open: boolean
  onClose: () => void
  /** Mois en cours. */
  current: string
  dataMonths: string[]
  /** Premier mois du budget affiché dans l'onglet. */
  shown: string | undefined
  onShow: (from: string) => void
}) {
  const settings = useSettings()
  const periods = budgetPeriods(settings)
  const running = periodAt(periods, current)?.from
  const [adding, setAdding] = useState(false)
  // Budget ajouté pendant que le volet est ouvert, signalé dans la liste.
  const [added, setAdded] = useState<string>()
  const close = () => {
    onClose()
    setAdding(false)
    setAdded(undefined)
  }
  // Mois proposés : ceux des relevés et les douze prochains, sauf ceux où un budget commence déjà ;
  // pour un budget, son mois de départ en plus.
  const ahead = Array.from({ length: 13 }, (_, i) => shiftMonth(current, i))
  const starts = new Set(settings.targetHistory.map((h) => h.from))
  const freeMonths = (own?: string) =>
    [...new Set([...dataMonths, ...ahead])]
      .filter((m) => !starts.has(m))
      .concat(own ?? [])
      .sort()
      .reverse()

  return (
    <Panel open={open} onClose={close} title="Budgets">
      <div className="space-y-2 p-4">
        <div className="divide-y overflow-hidden rounded-xl border bg-card">
          {adding ? (
            <NewBudget
              months={freeMonths()}
              current={current}
              onAdd={(from) => {
                useSettings.getState().addBudget(from)
                setAdded(from)
                setAdding(false)
              }}
              onCancel={() => setAdding(false)}
            />
          ) : (
            periods.length > 0 && <AddRow label="Nouveau budget" onClick={() => setAdding(true)} />
          )}
          {[...periods].reverse().map((period) => (
            <BudgetRow
              key={period.from}
              period={period}
              running={period.from === running}
              added={period.from === added}
              shown={period.from === shown}
              months={freeMonths(period.from)}
              onOpen={() => {
                onShow(period.from)
                close()
              }}
              onMove={(to) => {
                useSettings.getState().moveBudget(period.from, to)
                if (period.from === shown) onShow(to)
                if (period.from === added) setAdded(to)
              }}
              onRemove={() => {
                const label = formatPeriod(period.from, period.to)
                changeWithUndo(`« ${label} » supprimé`, () => useSettings.getState().removeBudget(period.from))
                // Le toast pour annuler passe sous le volet.
                close()
              }}
            />
          ))}
        </div>
        <p className="px-1 text-xs text-muted-foreground">
          {periods.length > 0 ? `Aucun budget avant ${formatMonth(periods[0].from).toLowerCase()}` : 'Aucun budget'}
        </p>
      </div>
    </Panel>
  )
}

function BudgetRow({
  period,
  running,
  added,
  shown,
  months,
  onOpen,
  onMove,
  onRemove,
}: {
  period: BudgetPeriod
  running: boolean
  added: boolean
  shown: boolean
  months: string[]
  onOpen: () => void
  onMove: (to: string) => void
  onRemove: () => void
}) {
  const settings = useSettings()
  const label = formatPeriod(period.from, period.to)
  return (
    <div className="flex min-h-12 items-center gap-2 pr-2">
      <button
        type="button"
        onClick={onOpen}
        aria-current={shown || undefined}
        className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2 pl-3 text-left text-sm transition-colors hover:bg-accent active:bg-accent"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary">
          <CalendarDays className="size-4 text-foreground" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{formatPeriod(period.from, period.to, true)}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {running && 'En cours · '}
            {added && 'Nouveau · '}
            Marge prévue <Amount cents={cushionTarget(settings, period.targets)} />
          </span>
        </span>
      </button>
      <Picker
        label={`Premier mois de « ${label} »`}
        size="sm"
        value={period.from}
        onChange={onMove}
        options={months.map((m) => ({ value: m, label: formatShortMonth(m) }))}
        className="shrink-0"
      />
      {!running && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Supprimer « ${label} »`}
          className="shrink-0 text-muted-foreground hover:text-loss"
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
      )}
    </div>
  )
}

/** Budget en cours de création : son premier mois, et celui dont il reprend les montants. */
function NewBudget({
  months,
  current,
  onAdd,
  onCancel,
}: {
  months: string[]
  current: string
  onAdd: (from: string) => void
  onCancel: () => void
}) {
  const settings = useSettings()
  const [from, setFrom] = useState(months.includes(current) ? current : (months.find((m) => m > current) ?? months[0]))
  const source = from === undefined ? undefined : budgetToCopy(settings, from)
  return (
    <div className="space-y-3 px-3 py-3 text-sm">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1">Nouveau budget</span>
        <Picker
          label="Premier mois du nouveau budget"
          size="sm"
          value={from ?? ''}
          onChange={setFrom}
          options={months.map((m) => ({ value: m, label: formatShortMonth(m) }))}
          className="shrink-0"
        />
      </div>
      {source && (
        <p className="text-xs text-muted-foreground">Reprend « {formatPeriod(source.from, source.to)} »</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={from === undefined} onClick={() => from && onAdd(from)}>
          Ajouter
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Annuler
        </Button>
      </div>
    </div>
  )
}
