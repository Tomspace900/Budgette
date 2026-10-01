import { CalendarClock, CalendarDays, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import { inputClass, MoneyInput } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { formatMonth, shiftMonth } from '@/domain/budgetMonth'
import { monthsOf } from '@/domain/months'
import { todayIso } from '@/domain/pace'
import { cushionTarget, monthlyShare, type PlannedExpense, type Targets, targetsFor } from '@/domain/settings'
import { usePeaProjection } from '@/features/savings/usePeaProjection'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { removeWithUndo, useSettings } from '@/store/settings'
import { AddRow, Field, Section } from './parts'

/**
 * Mois proposés pour dater une modification du budget : ceux des relevés, le mois en cours et
 * les deux suivants, du plus récent au plus ancien.
 */
function budgetMonths(dataMonths: string[], current: string): string[] {
  const all = new Set([...dataMonths, current, shiftMonth(current, 1), shiftMonth(current, 2)])
  return [...all].sort().reverse()
}

type PlannedEdit = { planned: PlannedExpense | null }

/**
 * Le budget du mois, lu comme une soustraction : du salaire à la marge. Une modification
 * s'enregistre aussitôt, à partir du mois choisi ; son effet sur la marge et le PEA s'affiche
 * sous la soustraction.
 */
export function BudgetTab() {
  const settings = useSettings()
  const transactions = useLedger((s) => s.transactions)
  const current = todayIso().slice(0, 7)
  // Une modification vaut à partir du mois en cours, sauf choix explicite d'un autre mois.
  const [month, setMonth] = useState(current)
  const months = budgetMonths(monthsOf(transactions), current)
  const targets = targetsFor(settings, month)
  const setTarget = (change: (t: Targets) => Targets) => settings.setTargets(month, change)

  const cushion = cushionTarget(settings, targets)
  const plannedTotal = settings.planned.reduce((s, p) => s + monthlyShare(p, targets), 0)
  const groceries = targets.envelopeGroceries
  const outings = targets.envelope - targets.envelopeGroceries

  const [edit, setEdit] = useState<PlannedEdit | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const openEdit = (value: PlannedEdit) => {
    setEdit(value)
    setEditOpen(true)
  }

  return (
    <div className="space-y-4">
      <Section
        title="Budget du mois"
        action={
          <Picker
            label="Mois à partir duquel le budget s'applique"
            value={month}
            onChange={setMonth}
            options={months.map((m) => ({
              value: m,
              label: `À partir de ${formatMonth(m).toLowerCase()}`,
              icon: <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
            }))}
            className="w-auto"
          />
        }
      >
        <Step sign="+" label="Salaire net">
          <MoneyInput
            label="Salaire net"
            tone="gain"
            value={targets.salary}
            onChange={(v) => setTarget((t) => ({ ...t, salary: v }))}
          />
        </Step>

        <div>
          <Step sign="−" label="Dépenses prévues">
            <Amount cents={plannedTotal} className="pr-3 text-sm" />
          </Step>
          <ul className="pb-1 pl-6 sm:pl-9">
            {settings.planned.map((planned) => (
              <li key={planned.id} className="flex items-center gap-2 pr-3">
                <button
                  type="button"
                  onClick={() => openEdit({ planned })}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 text-left text-sm transition-colors enabled:hover:bg-accent"
                >
                  <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate">{planned.name}</span>
                    {planned.period === 'yearly' && (
                      <span className="block text-xs text-muted-foreground">
                        par an · <Amount cents={monthlyShare(planned, targets)} />
                        /mois
                      </span>
                    )}
                  </span>
                </button>
                <MoneyInput
                  value={targets.planned[planned.id] ?? 0}
                  onChange={(v) => setTarget((t) => ({ ...t, planned: { ...t.planned, [planned.id]: v } }))}
                  label={`Montant prévu ${planned.period === 'yearly' ? 'par an ' : ''}pour ${planned.name}`}
                />
              </li>
            ))}
            <li className="-ml-1">
              <AddRow label="Nouvelle dépense prévue" onClick={() => openEdit({ planned: null })} />
            </li>
          </ul>
        </div>

        <Step sign="−" label="Courses">
          <MoneyInput
            label="Courses"
            value={groceries}
            onChange={(v) => setTarget((t) => ({ ...t, envelopeGroceries: v, envelope: v + outings }))}
          />
        </Step>
        <Step sign="−" label="Hors courses">
          <MoneyInput label="Hors courses" value={outings} onChange={(v) => setTarget((t) => ({ ...t, envelope: groceries + v }))} />
        </Step>
        <Step sign="−" label="Investissement (PEA)">
          <MoneyInput label="Investissement (PEA)" value={targets.dca} onChange={(v) => setTarget((t) => ({ ...t, dca: v }))} />
        </Step>
        <Step sign="−" label="Épargne Livret A">
          <MoneyInput
            label="Épargne Livret A"
            value={targets.livretProvision}
            onChange={(v) => setTarget((t) => ({ ...t, livretProvision: v }))}
          />
        </Step>
        <Step sign="=" label="Marge" strong>
          <Amount cents={cushion} className={cn('pr-3 text-sm font-medium', cushion < 0 ? 'text-loss' : 'text-gain')} />
        </Step>
      </Section>

      <BudgetEffect month={month} targets={targets} />

      <PlannedPanel edit={edit} open={editOpen} month={month} onClose={() => setEditOpen(false)} />
    </div>
  )
}

/** Ce que le budget du mois donne sur un an et pour le PEA. */
function BudgetEffect({ month, targets }: { month: string; targets: Targets }) {
  const settings = useSettings()
  const years = settings.projection.years
  const { projection } = usePeaProjection(month)
  const cushion = cushionTarget(settings, targets)
  return (
    <section aria-label="Effet du budget" className="space-y-2.5 rounded-xl border bg-card px-4 py-3">
      <dl className="space-y-1 text-xs">
        <Delta label="Marge mensuelle" value={cushion} />
        <Delta label="Marge sur un an" value={cushion * 12} />
        <Delta label={`PEA dans ${years} ans`} value={projection(targets.dca, years).at(-1)!.value} />
      </dl>
      {cushion < 0 && (
        <p className="text-xs text-loss">
          Ce budget dépense plus que le salaire : il manque <Amount cents={-cushion} /> par mois.
        </p>
      )}
    </section>
  )
}

function Delta({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>
        <Amount cents={value} className={cn('text-sm', value < 0 && 'text-loss')} />
      </dd>
    </div>
  )
}

/** Création ou modification d'une dépense prévue. */
function PlannedPanel({
  edit,
  open,
  month,
  onClose,
}: {
  edit: PlannedEdit | null
  open: boolean
  month: string
  onClose: () => void
}) {
  const planned = edit?.planned ?? null
  return (
    <Panel open={open} onClose={onClose} title={planned ? planned.name : 'Nouvelle dépense prévue'}>
      {/* La clé remet le formulaire à zéro pour chaque dépense ouverte. */}
      {edit && <PlannedForm key={planned?.id ?? 'new'} planned={planned} month={month} onDone={onClose} />}
    </Panel>
  )
}

function PlannedForm({ planned, month, onDone }: { planned: PlannedExpense | null; month: string; onDone: () => void }) {
  const settings = useSettings()
  const [name, setName] = useState(planned?.name ?? '')
  const [amount, setAmount] = useState(0)
  const [period, setPeriod] = useState(planned?.period ?? 'monthly')
  const valid = name.trim() !== ''
  const save = () => {
    if (!valid) return
    if (planned) {
      settings.updatePlanned(planned.id, { name: name.trim() })
      useSettings.getState().setPlannedPeriod(planned.id, period)
    } else {
      const id = settings.addPlanned(name.trim())
      if (period === 'yearly') useSettings.getState().updatePlanned(id, { period })
      if (amount > 0) useSettings.getState().setTargets(month, (t) => ({ ...t, planned: { ...t.planned, [id]: amount } }))
    }
    onDone()
  }
  return (
    <form
      className="space-y-4 p-4"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <Field
        label="Nom"
      >
        <input
          aria-label="Nom de la dépense prévue"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Loyer, assurance…"
          className={cn(inputClass, 'h-10 w-full')}
        />
      </Field>
      <Field label="Périodicité">
        <div className="flex gap-2" role="group" aria-label="Périodicité">
          {(
            [
              ['monthly', 'Mensuelle'],
              ['yearly', 'Annuelle'],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              type="button"
              variant={period === value ? 'secondary' : 'ghost'}
              aria-pressed={period === value}
              onClick={() => setPeriod(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </Field>
      {!planned && (
        <Field
          label={`Montant prévu ${period === 'yearly' ? 'par an ' : ''}à partir de ${formatMonth(month).toLowerCase()}`}
        >
          <MoneyInput value={amount} onChange={setAmount} label="Montant prévu" />
        </Field>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-2">
        <Button type="submit" disabled={!valid}>
          {planned ? 'Enregistrer' : 'Ajouter'}
        </Button>
        {planned && (
          <Button
            type="button"
            variant="ghost"
            className="ml-auto text-loss"
            onClick={() => {
              removeWithUndo(`« ${planned.name} » supprimée`, () => settings.removePlanned(planned.id))
              onDone()
            }}
          >
            <Trash2 /> Supprimer
          </Button>
        )}
      </div>
    </form>
  )
}

function Step({
  sign,
  label,
  strong,
  children,
}: {
  sign: '+' | '−' | '='
  label: string
  strong?: boolean
  children: React.ReactNode
}) {
  return (
    <div className={cn('flex min-h-12 items-center gap-3 px-3 py-2 text-sm', strong && 'border-t')}>
      <span className="num w-3 shrink-0 text-center text-muted-foreground" aria-hidden>
        {sign}
      </span>
      <span className={cn('min-w-0 flex-1', strong && 'font-medium')}>{label}</span>
      {children}
    </div>
  )
}
