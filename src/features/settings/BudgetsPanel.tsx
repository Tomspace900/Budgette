import { CalendarDays, ChevronRight, Copy, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { formatMonth, formatPeriod, shiftMonth } from '@/domain/budgetMonth'
import { type BudgetPeriod, budgetPeriods, cushionTarget, periodAt, withCopiedBudget } from '@/domain/settings'
import { cn } from '@/lib/utils'
import { changeWithUndo, useSettings } from '@/store/settings'

/**
 * Les budgets, du plus récent au plus ancien, sur une frise : un appui en ouvre un dans l'onglet,
 * « Copier » en crée un nouveau à partir d'un mois, « Supprimer » rend ses mois au budget d'avant.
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
  const [copying, setCopying] = useState<BudgetPeriod | null>(null)
  const close = () => {
    onClose()
    setCopying(null)
  }
  const show = (from: string) => {
    onShow(from)
    close()
  }
  return (
    <Panel open={open} onClose={close} title={copying ? 'Copier le budget' : 'Budgets'}>
      {copying ? (
        <CopyForm source={copying} current={current} dataMonths={dataMonths} onCopied={show} onCancel={() => setCopying(null)} />
      ) : (
        <Timeline current={current} shown={shown} onShow={show} onCopy={setCopying} onRemoved={close} />
      )}
    </Panel>
  )
}

function Timeline({
  current,
  shown,
  onShow,
  onCopy,
  onRemoved,
}: {
  current: string
  shown: string | undefined
  onShow: (from: string) => void
  onCopy: (period: BudgetPeriod) => void
  /** Le volet se ferme : le toast pour annuler passe sous lui. */
  onRemoved: () => void
}) {
  const settings = useSettings()
  const periods = budgetPeriods(settings)
  const running = periodAt(periods, current)?.from
  return (
    <ol className="p-4">
      {[...periods].reverse().map((period) => {
        const isRunning = period.from === running
        const label = formatPeriod(period.from, period.to)
        return (
          <li key={period.from} className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-x-3">
            <Rail filled={isRunning} />
            <div className="pb-3">
              <div className={cn('overflow-hidden rounded-xl border bg-card', period.from === shown && 'border-foreground/20')}>
                <button
                  type="button"
                  onClick={() => onShow(period.from)}
                  aria-current={period.from === shown || undefined}
                  className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors hover:bg-accent active:bg-accent"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate">{label}</span>
                      {isRunning && (
                        <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-xs text-muted-foreground">En cours</span>
                      )}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      Marge prévue <Amount cents={cushionTarget(settings, period.targets)} />
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </button>
                <div className="flex items-center gap-1 border-t px-1.5 py-1">
                  <Button type="button" variant="ghost" size="sm" onClick={() => onCopy(period)}>
                    <Copy /> Copier
                  </Button>
                  {!isRunning && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="ml-auto text-loss"
                      onClick={() => {
                        changeWithUndo(`« ${label} » supprimé`, () => useSettings.getState().removeBudget(period.from))
                        onRemoved()
                      }}
                    >
                      <Trash2 /> Supprimer
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </li>
        )
      })}
      <li className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-x-3">
        <span className="flex justify-center pt-1" aria-hidden>
          <span className="size-2.5 rounded-full border-[1.5px] border-dashed border-muted-foreground" />
        </span>
        <p className="text-sm text-muted-foreground">
          Aucun budget
          {periods.length > 0 && (
            <span className="block text-xs">avant {formatMonth(periods[0].from).toLowerCase()}</span>
          )}
        </p>
      </li>
    </ol>
  )
}

/** Point d'un budget sur la frise, plein pour le budget en cours, relié au suivant. */
function Rail({ filled }: { filled?: boolean }) {
  return (
    <span className="flex flex-col items-center pt-4" aria-hidden>
      <span className={cn('size-2.5 shrink-0 rounded-full border-[1.5px] border-foreground', filled && 'bg-foreground')} />
      <span className="mt-1 w-px flex-1 bg-border" />
    </span>
  )
}

/**
 * Copie d'un budget : seul son premier mois se choisit ; elle dure jusqu'au budget suivant. La
 * frise obtenue s'affiche avant de valider.
 */
function CopyForm({
  source,
  current,
  dataMonths,
  onCopied,
  onCancel,
}: {
  source: BudgetPeriod
  current: string
  dataMonths: string[]
  onCopied: (from: string) => void
  onCancel: () => void
}) {
  const settings = useSettings()
  // Les mois des relevés et les douze prochains, pour préparer un budget à l'avance.
  const ahead = Array.from({ length: 13 }, (_, i) => shiftMonth(current, i))
  const months = [...new Set([...dataMonths, ...ahead])].filter((m) => m !== source.from).sort().reverse()
  const [from, setFrom] = useState(current !== source.from ? current : shiftMonth(current, 1))
  const result = budgetPeriods({ targetHistory: withCopiedBudget(settings.targetHistory, source.from, from) }).reverse()
  const replaced = budgetPeriods(settings).find((p) => p.from === from)
  const copy = () => {
    changeWithUndo(`Budget copié dès ${formatMonth(from).toLowerCase()}`, () => useSettings.getState().copyBudget(source.from, from))
    onCopied(from)
  }
  return (
    <div className="space-y-4 p-4">
      <p className="text-sm">{formatPeriod(source.from, source.to)}</p>
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">À partir de</p>
        <Picker
          label="Premier mois de la copie"
          value={from}
          onChange={setFrom}
          className="h-10 w-full"
          options={months.map((m) => ({
            value: m,
            label: formatMonth(m),
            icon: <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
          }))}
        />
      </div>
      <ol className="space-y-2 rounded-xl border bg-card px-3 py-2.5 text-sm" aria-label="Budgets après la copie">
        {result.map((p) => (
          <li key={p.from} className="flex items-center gap-2.5">
            <span
              className={cn('size-2 shrink-0 rounded-full border-[1.5px] border-foreground', p.from === from && 'bg-foreground')}
              aria-hidden
            />
            <span className={cn('truncate', p.from !== from && 'text-muted-foreground')}>{formatPeriod(p.from, p.to)}</span>
            {p.from === from && <span className="shrink-0 text-xs text-muted-foreground">copie</span>}
          </li>
        ))}
      </ol>
      {replaced && (
        <p className="text-xs text-muted-foreground">Remplace « {formatPeriod(replaced.from, replaced.to)} ».</p>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-2">
        <Button type="button" onClick={copy}>
          Copier
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Retour
        </Button>
      </div>
    </div>
  )
}
