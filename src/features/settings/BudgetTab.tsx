import { CalendarDays, FlaskConical, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { CategoryPicker } from '@/components/CategoryPicker'
import { inputClass, MoneyInput } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { formatMonth, shiftMonth } from '@/domain/budgetMonth'
import { monthsOf } from '@/domain/months'
import { todayIso } from '@/domain/pace'
import { cushionTarget, FALLBACK, type Line, type Targets, targetsFor } from '@/domain/settings'
import { usePeaProjection } from '@/features/savings/usePeaProjection'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { removeWithUndo, restoreSettings, snapshotSettings, useSettings } from '@/store/settings'
import { toastUndo } from '@/store/toast'
import { AddRow, Field, Section } from './parts'

/**
 * Mois proposés pour dater une modification du budget : ceux des relevés, le mois en cours et
 * les deux suivants, du plus récent au plus ancien.
 */
function budgetMonths(dataMonths: string[], current: string): string[] {
  const all = new Set([...dataMonths, current, shiftMonth(current, 1), shiftMonth(current, 2)])
  return [...all].sort().reverse()
}

type LineEdit = { line: Line } | { line: null }

/**
 * Le budget du mois, lu comme une soustraction : du salaire à ce qui reste sur le compte courant.
 * En mode simulation, les montants se modifient sans rien enregistrer, et l'effet sur la marge
 * et le PEA s'affiche en tête jusqu'à ce qu'on applique ou qu'on abandonne.
 */
export function BudgetTab() {
  const settings = useSettings()
  const transactions = useLedger((s) => s.transactions)
  const current = todayIso().slice(0, 7)
  // Une modification vaut à partir du mois en cours, sauf choix explicite d'un autre mois.
  const [month, setMonth] = useState(current)
  const months = budgetMonths(monthsOf(transactions), current)
  const saved = targetsFor(settings, month)

  const [draft, setDraft] = useState<Targets | null>(null)
  // Charge fixe hypothétique : elle devient une dépense prévue si l'on applique.
  const [extra, setExtra] = useState(0)
  const simulating = draft !== null
  const targets = draft ?? saved
  const setTarget = (change: (t: Targets) => Targets) =>
    simulating ? setDraft(change(targets)) : settings.setTargets(month, change)

  const cushion = cushionTarget(settings, targets) - (simulating ? extra : 0)
  const planned = settings.lines.reduce((s, l) => s + (targets.lines[l.id] ?? 0), 0)
  const groceries = targets.envelopeGroceries
  const outings = targets.envelope - targets.envelopeGroceries

  const [edit, setEdit] = useState<LineEdit | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const openEdit = (value: LineEdit) => {
    setEdit(value)
    setEditOpen(true)
  }

  const stopSimulation = () => {
    setDraft(null)
    setExtra(0)
  }
  const apply = () => {
    if (!draft) return
    const snapshot = snapshotSettings()
    const state = useSettings.getState()
    state.setTargets(month, () => draft)
    if (extra > 0) {
      const id = state.addLine('Nouvelle dépense prévue', FALLBACK)
      state.setTargets(month, (t) => ({ ...t, lines: { ...t.lines, [id]: extra } }))
    }
    stopSimulation()
    toastUndo(`Budget appliqué à partir de ${formatMonth(month).toLowerCase()}`, () => restoreSettings(snapshot))
  }

  return (
    <div className="space-y-4">
      {simulating && (
        <SimulationSummary
          month={month}
          saved={saved}
          draft={draft}
          extra={extra}
          onApply={apply}
          onCancel={stopSimulation}
        />
      )}

      <Section
        title={simulating ? 'Budget simulé' : 'Budget du mois'}
        hint={
          simulating
            ? 'Modifiez les montants librement : rien n’est enregistré tant que vous n’appliquez pas.'
            : 'Une modification vaut pour le mois choisi et les suivants ; les mois antérieurs gardent leur budget.'
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Picker
              label="Mois à partir duquel le budget s'applique"
              value={month}
              onChange={(m) => {
                setMonth(m)
                stopSimulation()
              }}
              options={months.map((m) => ({
                value: m,
                label: `À partir de ${formatMonth(m).toLowerCase()}`,
                icon: <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
              }))}
              className="w-auto"
            />
            {!simulating && (
              <Button variant="secondary" size="sm" className="h-8" onClick={() => setDraft(saved)}>
                <FlaskConical /> Simuler
              </Button>
            )}
          </div>
        }
      >
        <Step sign="+" label="Salaire net">
          <MoneyInput label="Salaire net" value={targets.salary} onChange={(v) => setTarget((t) => ({ ...t, salary: v }))} />
        </Step>

        <div>
          <Step sign="−" label="Dépenses prévues" note="Attendues chaque mois sur le compte courant : loyer, abonnements…">
            <Amount cents={planned} className="pr-3 text-sm" />
          </Step>
          <ul className="pb-1 pl-6 sm:pl-9">
            {settings.lines.map((line) => (
              <li key={line.id} className="flex items-center gap-2 pr-3">
                <button
                  type="button"
                  disabled={simulating}
                  onClick={() => openEdit({ line })}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 text-left text-sm transition-colors enabled:hover:bg-accent"
                >
                  <CategoryIcon category={settings.categories.find((c) => c.id === line.categoryId)} />
                  <span className="truncate">{line.name}</span>
                </button>
                <MoneyInput
                  value={targets.lines[line.id] ?? 0}
                  onChange={(v) => setTarget((t) => ({ ...t, lines: { ...t.lines, [line.id]: v } }))}
                  label={`Montant prévu pour ${line.name}`}
                />
              </li>
            ))}
            {simulating ? (
              <li className="flex items-center gap-2 pr-3">
                <span className="flex min-h-11 flex-1 items-center px-2 text-sm text-muted-foreground">
                  Nouvelle charge fixe
                </span>
                <MoneyInput value={extra} onChange={setExtra} label="Nouvelle charge fixe simulée" />
              </li>
            ) : (
              <li className="-ml-1">
                <AddRow label="Nouvelle dépense prévue" onClick={() => openEdit({ line: null })} />
              </li>
            )}
          </ul>
        </div>

        <Step sign="−" label="Courses" note="Payées avec la carte">
          <MoneyInput
            label="Courses"
            value={groceries}
            onChange={(v) => setTarget((t) => ({ ...t, envelopeGroceries: v, envelope: v + outings }))}
          />
        </Step>
        <Step sign="−" label="Sorties" note="Restos, loisirs, shopping : tout le reste de la carte">
          <MoneyInput label="Sorties" value={outings} onChange={(v) => setTarget((t) => ({ ...t, envelope: groceries + v }))} />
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
        <Step sign="=" label="Marge" note="Ce qui reste sur le compte courant ; tout débit imprévu l'entame" strong>
          <Amount cents={cushion} className={cn('pr-3 text-sm font-medium', cushion < 0 && 'text-loss')} />
        </Step>
      </Section>

      <LinePanel edit={edit} open={editOpen} month={month} onClose={() => setEditOpen(false)} />
    </div>
  )
}

/** En tête de la simulation : ce qu'elle change, et de quoi l'appliquer ou l'abandonner. */
function SimulationSummary({
  month,
  saved,
  draft,
  extra,
  onApply,
  onCancel,
}: {
  month: string
  saved: Targets
  draft: Targets
  extra: number
  onApply: () => void
  onCancel: () => void
}) {
  const settings = useSettings()
  const years = settings.projection.years
  const { projection } = usePeaProjection(month)
  const before = cushionTarget(settings, saved)
  const after = cushionTarget(settings, draft) - extra
  const peaBefore = projection(saved.dca, years).at(-1)!.value
  const peaAfter = projection(draft.dca, years).at(-1)!.value
  return (
    <section
      aria-label="Simulation en cours"
      className="sticky top-[calc(3.75rem+var(--safe-top))] z-10 space-y-2.5 rounded-xl border border-dashed border-foreground/30 bg-card/95 px-4 py-3 backdrop-blur md:top-2"
    >
      <p className="flex items-baseline gap-1.5 text-sm font-medium">
        <FlaskConical className="size-4 self-center" aria-hidden /> Simulation
        <span className="text-xs font-normal text-muted-foreground">
          · à partir de {formatMonth(month).toLowerCase()}
        </span>
      </p>
      <dl className="space-y-1 text-xs">
        <Delta label="Marge mensuelle" before={before} after={after} />
        <Delta label="Marge sur un an" before={before * 12} after={after * 12} />
        <Delta label={`PEA dans ${years} ans`} before={peaBefore} after={peaAfter} />
      </dl>
      {after < 0 && (
        <p className="text-xs text-loss">
          Ce budget dépense plus que le salaire : il manque <Amount cents={-after} /> par mois.
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" onClick={onApply}>
          Appliquer
        </Button>
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onCancel}>
          Abandonner
        </Button>
      </div>
    </section>
  )
}

function Delta({ label, before, after }: { label: string; before: number; after: number }) {
  const diff = after - before
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex items-baseline gap-2">
        {diff !== 0 && <Amount cents={diff} sign className={diff > 0 ? 'text-gain' : 'text-loss'} />}
        <Amount cents={after} className={cn('text-sm', after < 0 && 'text-loss')} />
      </dd>
    </div>
  )
}

/** Création ou modification d'une dépense prévue. */
function LinePanel({
  edit,
  open,
  month,
  onClose,
}: {
  edit: LineEdit | null
  open: boolean
  month: string
  onClose: () => void
}) {
  const line = edit?.line ?? null
  return (
    <Panel open={open} onClose={onClose} title={line ? line.name : 'Nouvelle dépense prévue'}>
      {/* La clé remet le formulaire à zéro pour chaque dépense ouverte. */}
      {edit && <LineForm key={line?.id ?? 'new'} line={line} month={month} onDone={onClose} />}
    </Panel>
  )
}

function LineForm({ line, month, onDone }: { line: Line | null; month: string; onDone: () => void }) {
  const settings = useSettings()
  const [name, setName] = useState(line?.name ?? '')
  const [categoryId, setCategoryId] = useState(line?.categoryId ?? FALLBACK)
  const [amount, setAmount] = useState(0)
  const valid = name.trim() !== ''
  const save = () => {
    if (!valid) return
    if (line) {
      settings.updateLine(line.id, { name: name.trim(), categoryId })
    } else {
      const id = settings.addLine(name.trim(), categoryId)
      if (amount > 0) settings.setTargets(month, (t) => ({ ...t, lines: { ...t.lines, [id]: amount } }))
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
      <Field label="Nom">
        <input
          aria-label="Nom de la dépense prévue"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Loyer, assurance…"
          className={cn(inputClass, 'h-10 w-full')}
        />
      </Field>
      <Field label="Catégorie" hint="Les opérations rattachées à cette dépense y sont comptées dans les dépenses par catégorie.">
        <CategoryPicker label="Catégorie" value={categoryId} onChange={setCategoryId} className="h-10 w-full" />
      </Field>
      {!line && (
        <Field label={`Montant prévu à partir de ${formatMonth(month).toLowerCase()}`}>
          <MoneyInput value={amount} onChange={setAmount} label="Montant prévu" />
        </Field>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-2">
        <Button type="submit" disabled={!valid}>
          {line ? 'Enregistrer' : 'Ajouter'}
        </Button>
        {line && (
          <Button
            type="button"
            variant="ghost"
            className="ml-auto text-loss"
            onClick={() => {
              removeWithUndo(`« ${line.name} » supprimée`, () => settings.removeLine(line.id))
              onDone()
            }}
          >
            <Trash2 /> Supprimer
          </Button>
        )}
      </div>
      {line && (
        <p className="text-xs text-muted-foreground">Supprimer retire aussi ses règles ; « Annuler » les rétablit.</p>
      )}
    </form>
  )
}

function Step({
  sign,
  label,
  note,
  strong,
  children,
}: {
  sign: '+' | '−' | '='
  label: string
  note?: string
  strong?: boolean
  children: React.ReactNode
}) {
  return (
    <div className={cn('flex min-h-12 items-center gap-3 px-3 py-2 text-sm', strong && 'border-t')}>
      <span className="num w-3 shrink-0 text-center text-muted-foreground" aria-hidden>
        {sign}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn(strong && 'font-medium')}>{label}</span>
        {note && <span className="block text-xs text-muted-foreground">{note}</span>}
      </span>
      {children}
    </div>
  )
}
