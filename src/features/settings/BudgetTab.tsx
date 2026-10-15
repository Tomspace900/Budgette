import { CalendarDays, Copy, Flag, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { Amount } from '@/components/Amount'
import { inputClass, MoneyInput } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { formatMonth, shiftMonth } from '@/domain/budgetMonth'
import { monthsOf } from '@/domain/months'
import { todayIso } from '@/domain/pace'
import {
  cushionTarget,
  type Envelope,
  envelopeOf,
  envelopesOf,
  envelopesTarget,
  envelopeTarget,
  type ExpectedIncome,
  goalsOf,
  goalTarget,
  incomesOf,
  incomeTarget,
  monthlyShare,
  natureOf,
  type PlannedExpense,
  referenceIncomeOf,
  type SavingsGoal,
  type Targets,
  targetsFor,
  versionsToCopy,
} from '@/domain/settings'
import { useProjection } from '@/features/savings/useProjection'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { changeWithUndo, removeWithUndo, useSettings } from '@/store/settings'
import { AddRow, Field, ListRow, PosteIcon, Section } from './parts'

/**
 * Mois proposés pour dater une modification du budget : ceux des relevés, le mois en cours et
 * les deux suivants, du plus récent au plus ancien.
 */
function budgetMonths(dataMonths: string[], current: string): string[] {
  const all = new Set([...dataMonths, current, shiftMonth(current, 1), shiftMonth(current, 2)])
  return [...all].sort().reverse()
}

/** Volet ouvert : un poste existant, ou `null` pour en créer un. */
type Edit =
  | { kind: 'income'; item: ExpectedIncome | null }
  | { kind: 'planned'; item: PlannedExpense | null }
  | { kind: 'envelope'; item: Envelope | null }
  | { kind: 'goal'; item: SavingsGoal | null }
  | { kind: 'copy' }

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`
/** Quelques noms, puis le nombre des autres. */
const names = (list: string[], max = 3) =>
  list.length <= max ? list.join(', ') : `${list.slice(0, max).join(', ')} +${list.length - max}`

/**
 * Le budget du mois : quatre listes de postes, chacun avec sa cible, puis la marge. Un poste
 * s'ouvre dans son volet, montant prêt à être retapé ; il s'enregistre à partir du mois choisi.
 */
export function BudgetTab() {
  const settings = useSettings()
  const transactions = useLedger((s) => s.transactions)
  const current = todayIso().slice(0, 7)
  // Une modification vaut à partir du mois en cours, sauf choix explicite d'un autre mois.
  const [month, setMonth] = useState(current)
  const dataMonths = monthsOf(transactions)
  const months = budgetMonths(dataMonths, current)
  const targets = targetsFor(settings, month)
  const copyable = versionsToCopy(settings, month)

  const [edit, setEdit] = useState<Edit | null>(null)
  const [open, setOpen] = useState(false)
  // Un poste existant s'ouvre sur son montant ; un nouveau, sur son nom.
  const amountRef = useRef<HTMLInputElement>(null)
  const openEdit = (value: Edit) => {
    setEdit(value)
    setOpen(true)
  }

  const incomes = incomesOf(settings)
  const envelopes = envelopesOf(settings)
  const goals = goalsOf(settings)
  const reference = referenceIncomeOf(settings)
  const incomeTotal = incomes.reduce((s, i) => s + incomeTarget(i.id, targets), 0)
  const plannedTotal = settings.planned.reduce((s, p) => s + monthlyShare(p, targets), 0)
  const envelopeTotal = envelopesTarget(settings, targets)
  const goalTotal = goals.reduce((s, g) => s + goalTarget(g.id, targets), 0)
  const cushion = cushionTarget(settings, targets)

  const rulesOf = (id: string) => settings.rules.filter((r) => r.plannedId === id).length
  const categoriesOf = (keep: (id: string) => boolean) =>
    settings.categories.filter((c) => keep(c.id)).map((c) => c.name)
  const isExpense = (id: string) => natureOf(id, settings) === 'expense'

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="text-sm font-medium">Budget du mois</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Picker
            label="Mois à partir duquel les montants s'appliquent"
            value={month}
            onChange={setMonth}
            options={months.map((m) => ({
              value: m,
              label: `Montants dès ${formatMonth(m).toLowerCase()}`,
              icon: <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
            }))}
            className="w-auto"
          />
          {copyable.length > 0 && (
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => openEdit({ kind: 'copy' })}>
              <Copy /> Reprendre un mois
            </Button>
          )}
        </div>
      </div>

      <Section title="Revenus prévus" action={<Total cents={incomeTotal} gain />}>
        {incomes.map((income) => {
          const detail = [income.id === reference ? 'Référence du mois' : '', plural(rulesOf(income.id), 'règle')]
          return (
            <PosteRow
              key={income.id}
              kind="income"
              name={income.name}
              detail={detail.filter(Boolean).join(' · ')}
              onOpen={() => openEdit({ kind: 'income', item: income })}
              amount={<Amount cents={incomeTarget(income.id, targets)} className="text-sm text-gain" />}
            />
          )
        })}
        <AddRow label="Nouveau revenu prévu" onClick={() => openEdit({ kind: 'income', item: null })} />
      </Section>

      <Section title="Dépenses prévues" action={<Total cents={-plannedTotal} />}>
        {settings.planned.map((planned) => {
          const rules = rulesOf(planned.id)
          const yearly = planned.period === 'yearly'
          const period = yearly ? (
            <>
              Annuelle · <Amount cents={targets.planned[planned.id] ?? 0} />
              /an
            </>
          ) : (
            'Mensuelle'
          )
          return (
            <PosteRow
              key={planned.id}
              kind="planned"
              name={planned.name}
              detail={
                <>
                  {period} · {plural(rules, 'règle')}
                </>
              }
              onOpen={() => openEdit({ kind: 'planned', item: planned })}
              // Une annuelle se lit à sa part du mois ; son volet donne son montant par an.
              amount={<Amount cents={monthlyShare(planned, targets)} className="text-sm" />}
            />
          )
        })}
        <AddRow label="Nouvelle dépense prévue" onClick={() => openEdit({ kind: 'planned', item: null })} />
      </Section>

      <Section title="Enveloppes" action={<Total cents={-envelopeTotal} />}>
        {envelopes.map((envelope) => {
          const fed = categoriesOf((id) => isExpense(id) && envelopeOf(id, settings) === envelope.id)
          return (
            <PosteRow
              key={envelope.id}
              kind="envelope"
              name={envelope.name}
              detail={fed.length ? names(fed) : 'Aucune catégorie'}
              onOpen={() => openEdit({ kind: 'envelope', item: envelope })}
              amount={<Amount cents={envelopeTarget(envelope.id, targets)} className="text-sm" />}
            />
          )
        })}
        <AddRow label="Nouvelle enveloppe" onClick={() => openEdit({ kind: 'envelope', item: null })} />
      </Section>

      <Section title="Objectifs d'épargne" action={<Total cents={-goalTotal} />}>
        {goals.map((goal) => {
          const rules = rulesOf(goal.id)
          return (
            <PosteRow
              key={goal.id}
              kind={goal.type}
              name={goal.name}
              detail={plural(rules, 'règle')}
              onOpen={() => openEdit({ kind: 'goal', item: goal })}
              amount={<Amount cents={goalTarget(goal.id, targets)} className="text-sm" />}
            />
          )
        })}
        <AddRow label="Nouvel objectif d'épargne" onClick={() => openEdit({ kind: 'goal', item: null })} />
      </Section>

      <section aria-label="Marge prévue" className="space-y-3 rounded-xl border bg-card px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-sm font-medium">Marge prévue</h2>
          <Amount cents={cushion} className={cn('text-2xl font-medium', cushion < 0 ? 'text-loss' : 'text-gain')} />
        </div>
        <dl className="space-y-1 border-t pt-2.5 text-xs">
          <Delta label="Revenus prévus" value={incomeTotal} sign />
          <Delta label="Dépenses prévues" value={-plannedTotal} sign />
          <Delta label="Enveloppes" value={-envelopeTotal} sign />
          <Delta label="Objectifs d'épargne" value={-goalTotal} sign />
        </dl>
        <BudgetEffect targets={targets} />
      </section>

      <StartMonth dataMonths={dataMonths} current={current} />

      <Panel
        open={open}
        onClose={() => setOpen(false)}
        title={panelTitle(edit)}
        initialFocus={edit && 'item' in edit && edit.item ? amountRef : undefined}
      >
        {edit?.kind === 'copy' && (
          <ul className="divide-y">
            {copyable.map((from) => (
              <li key={from}>
                <ListRow
                  icon={<CalendarDays className="size-4 text-foreground" aria-hidden />}
                  label={`Montants dès ${formatMonth(from).toLowerCase()}`}
                  detail={
                    <>
                      Marge prévue <Amount cents={cushionTarget(settings, targetsFor(settings, from))} />
                    </>
                  }
                  onClick={() => {
                    changeWithUndo(`Montants repris dès ${formatMonth(month).toLowerCase()}`, () =>
                      useSettings.getState().setTargets(month, () => targetsFor(useSettings.getState(), from)),
                    )
                    setOpen(false)
                  }}
                />
              </li>
            ))}
          </ul>
        )}
        {edit?.kind === 'income' && (
          <IncomeForm
            key={edit.item?.id ?? 'new'}
            income={edit.item}
            month={month}
            amountRef={amountRef}
            onDone={() => setOpen(false)}
          />
        )}
        {edit?.kind === 'planned' && (
          <PlannedForm
            key={edit.item?.id ?? 'new'}
            planned={edit.item}
            month={month}
            amountRef={amountRef}
            onDone={() => setOpen(false)}
          />
        )}
        {edit?.kind === 'envelope' && (
          <EnvelopeForm
            key={edit.item?.id ?? 'new'}
            envelope={edit.item}
            month={month}
            amountRef={amountRef}
            onDone={() => setOpen(false)}
          />
        )}
        {edit?.kind === 'goal' && (
          <GoalForm
            key={edit.item?.id ?? 'new'}
            goal={edit.item}
            month={month}
            amountRef={amountRef}
            onDone={() => setOpen(false)}
          />
        )}
      </Panel>
    </div>
  )
}

function panelTitle(edit: Edit | null): string {
  if (!edit) return ''
  if (edit.kind === 'copy') return 'Reprendre les montants de…'
  if (edit.item) return edit.item.name
  return {
    income: 'Nouveau revenu prévu',
    planned: 'Nouvelle dépense prévue',
    envelope: 'Nouvelle enveloppe',
    goal: "Nouvel objectif d'épargne",
  }[edit.kind]
}

/**
 * Mois de départ : la marge se cumule à partir de lui. Un mois d'avant le premier relevé revient à
 * tout compter.
 */
function StartMonth({ dataMonths, current }: { dataMonths: string[]; current: string }) {
  const startMonth = useSettings((s) => s.startMonth)
  const setStartMonth = useSettings((s) => s.setStartMonth)
  const first = dataMonths[0] ?? current
  const months = [...new Set([...dataMonths, current, startMonth])].sort().reverse()
  return (
    <Section title="Suivi">
      <div className="flex min-h-12 items-center gap-3 px-3 py-2 text-sm">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary">
          <Flag className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">Mois de départ</span>
        <Picker
          label="Mois de départ"
          size="sm"
          value={startMonth}
          onChange={setStartMonth}
          options={months.map((m) => ({ value: m, label: m < first ? 'Premier relevé' : formatMonth(m) }))}
        />
      </div>
    </Section>
  )
}

function Total({ cents, gain }: { cents: number; gain?: boolean }) {
  return <Amount cents={cents} sign className={cn('text-sm', gain ? 'text-gain' : 'text-muted-foreground')} />
}

/** Ligne d'un poste : un appui ouvre son volet, où se change aussi son montant. */
function PosteRow({
  kind,
  name,
  detail,
  onOpen,
  amount,
}: {
  kind: React.ComponentProps<typeof PosteIcon>['kind']
  name: string
  detail: React.ReactNode
  onOpen: () => void
  amount: React.ReactNode
}) {
  return (
    <ListRow
      icon={<PosteIcon kind={kind} className="size-4 text-foreground" />}
      label={name}
      detail={detail}
      trailing={amount}
      onClick={onOpen}
    />
  )
}

/** Ce que le budget du mois donne sur un an et pour les placements. */
function BudgetEffect({ targets }: { targets: Targets }) {
  const settings = useSettings()
  const years = settings.projection.years
  const { projection } = useProjection()
  const cushion = cushionTarget(settings, targets)
  const invested = goalsOf(settings)
    .filter((g) => g.type === 'investment')
    .reduce((s, g) => s + goalTarget(g.id, targets), 0)
  return (
    <>
      <dl className="space-y-1 border-t pt-2.5 text-xs">
        <Delta label="Marge sur un an" value={cushion * 12} />
        <Delta label={`Placements dans ${years} ans`} value={projection(invested, years).at(-1)!.value} />
      </dl>
      {cushion < 0 && (
        <p className="text-xs text-loss">
          Ce budget dépense plus que les revenus prévus : il manque <Amount cents={-cushion} /> par mois.
        </p>
      )}
    </>
  )
}

function Delta({ label, value, sign }: { label: string; value: number; sign?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>
        <Amount cents={value} sign={sign} className={cn('text-sm', !sign && value < 0 && 'text-loss')} />
      </dd>
    </div>
  )
}

function FormActions({ editing, valid, onRemove }: { editing: boolean; valid: boolean; onRemove?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 pt-2">
      <Button type="submit" disabled={!valid}>
        {editing ? 'Enregistrer' : 'Ajouter'}
      </Button>
      {onRemove && (
        <Button type="button" variant="ghost" className="ml-auto text-loss" onClick={onRemove}>
          <Trash2 /> Supprimer
        </Button>
      )}
    </div>
  )
}

function NameField({ value, onChange, label, placeholder }: { value: string; onChange: (v: string) => void; label: string; placeholder: string }) {
  return (
    <Field label="Nom">
      <input
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={cn(inputClass, 'h-10 w-full')}
      />
    </Field>
  )
}

type AmountRef = React.RefObject<HTMLInputElement | null>

/** Montant prévu d'un poste, à partir du mois choisi. */
function AmountField({
  month,
  value,
  onChange,
  yearly,
  inputRef,
}: {
  month: string
  value: number
  onChange: (v: number) => void
  yearly?: boolean
  inputRef: AmountRef
}) {
  return (
    <Field label={`Montant prévu ${yearly ? 'par an ' : 'par mois '}à partir de ${formatMonth(month).toLowerCase()}`}>
      <MoneyInput ref={inputRef} value={value} onChange={onChange} label="Montant prévu" className="h-10 w-full text-base" />
    </Field>
  )
}

/** Un revenu prévu : son nom et s'il est la référence du mois ; les règles y rattachent les opérations. */
function IncomeForm({
  income,
  month,
  amountRef,
  onDone,
}: {
  income: ExpectedIncome | null
  month: string
  amountRef: AmountRef
  onDone: () => void
}) {
  const settings = useSettings()
  const stored = income ? incomeTarget(income.id, targetsFor(settings, month)) : 0
  const [name, setName] = useState(income?.name ?? '')
  const [amount, setAmount] = useState(stored)
  const [reference, setReference] = useState(!!income && referenceIncomeOf(settings) === income.id)
  const valid = name.trim() !== ''
  const save = () => {
    if (!valid) return
    const state = useSettings.getState()
    const id = income?.id ?? state.addIncome(name.trim())
    if (income) state.renameIncome(id, name.trim())
    if (amount !== stored) state.setTargets(month, (t) => ({ ...t, incomes: { ...t.incomes, [id]: amount } }))
    if (reference) state.setReferenceIncome(id)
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
      <NameField value={name} onChange={setName} label="Nom du revenu prévu" placeholder="Salaire, allocations…" />
      <AmountField month={month} value={amount} onChange={setAmount} inputRef={amountRef} />
      <Field label="Référence du mois">
        <div className="flex gap-2" role="group" aria-label="Référence du mois">
          {(
            [
              [true, 'Oui'],
              [false, 'Non'],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={label}
              type="button"
              variant={reference === value ? 'secondary' : 'ghost'}
              aria-pressed={reference === value}
              // La référence se change en en désignant une autre : un revenu ne la quitte pas seul.
              disabled={!value && !!income && referenceIncomeOf(settings) === income.id}
              onClick={() => setReference(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </Field>
      <FormActions
        editing={!!income}
        valid={valid}
        onRemove={
          income
            ? () => {
                removeWithUndo(`« ${income.name} » supprimé`, () => settings.removeIncome(income.id))
                onDone()
              }
            : undefined
        }
      />
    </form>
  )
}

/** Une enveloppe : son nom ; chaque catégorie de dépense choisit la sienne. */
function EnvelopeForm({
  envelope,
  month,
  amountRef,
  onDone,
}: {
  envelope: Envelope | null
  month: string
  amountRef: AmountRef
  onDone: () => void
}) {
  const settings = useSettings()
  const stored = envelope ? envelopeTarget(envelope.id, targetsFor(settings, month)) : 0
  const [name, setName] = useState(envelope?.name ?? '')
  const [amount, setAmount] = useState(stored)
  const last = envelopesOf(settings).length <= 1
  const valid = name.trim() !== ''
  const save = () => {
    if (!valid) return
    const state = useSettings.getState()
    const id = envelope?.id ?? state.addEnvelope(name.trim())
    if (envelope) state.renameEnvelope(id, name.trim())
    if (amount !== stored) state.setTargets(month, (t) => ({ ...t, envelopes: { ...t.envelopes, [id]: amount } }))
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
      <NameField value={name} onChange={setName} label="Nom de l'enveloppe" placeholder="Essentiel, plaisir, voiture…" />
      <AmountField month={month} value={amount} onChange={setAmount} inputRef={amountRef} />
      <FormActions
        editing={!!envelope}
        valid={valid}
        onRemove={
          envelope && !last
            ? () => {
                removeWithUndo(`« ${envelope.name} » supprimée`, () => settings.removeEnvelope(envelope.id))
                onDone()
              }
            : undefined
        }
      />
    </form>
  )
}

/** Une dépense prévue : son nom, sa périodicité et, pour une annuelle, son montant par an. */
function PlannedForm({
  planned,
  month,
  amountRef,
  onDone,
}: {
  planned: PlannedExpense | null
  month: string
  amountRef: AmountRef
  onDone: () => void
}) {
  const settings = useSettings()
  const targets = targetsFor(settings, month)
  const [name, setName] = useState(planned?.name ?? '')
  const [period, setPeriod] = useState(planned?.period ?? 'monthly')
  const [amount, setAmount] = useState(planned ? (targets.planned[planned.id] ?? 0) : 0)
  const yearly = period === 'yearly'
  // Changer de périodicité convertit le montant (×12 ou ÷12), comme les cibles à l'enregistrement.
  const choosePeriod = (next: 'monthly' | 'yearly') => {
    if (next === period) return
    setAmount((a) => (next === 'yearly' ? a * 12 : Math.round(a / 12)))
    setPeriod(next)
  }
  const valid = name.trim() !== ''
  const save = () => {
    if (!valid) return
    const state = useSettings.getState()
    const id = planned?.id ?? state.addPlanned(name.trim())
    if (planned) state.updatePlanned(id, { name: name.trim() })
    state.setPlannedPeriod(id, period)
    const stored = targetsFor(useSettings.getState(), month).planned[id] ?? 0
    if (amount !== stored) state.setTargets(month, (t) => ({ ...t, planned: { ...t.planned, [id]: amount } }))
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
      <NameField value={name} onChange={setName} label="Nom de la dépense prévue" placeholder="Loyer, assurance…" />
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
              onClick={() => choosePeriod(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </Field>
      <AmountField month={month} value={amount} onChange={setAmount} yearly={yearly} inputRef={amountRef} />
      <FormActions
        editing={!!planned}
        valid={valid}
        onRemove={
          planned
            ? () => {
                removeWithUndo(`« ${planned.name} » supprimée`, () => settings.removePlanned(planned.id))
                onDone()
              }
            : undefined
        }
      />
    </form>
  )
}

/** Un objectif d'épargne : son nom et, à sa création, le type de comptes qu'il suit. */
function GoalForm({
  goal,
  month,
  amountRef,
  onDone,
}: {
  goal: SavingsGoal | null
  month: string
  amountRef: AmountRef
  onDone: () => void
}) {
  const settings = useSettings()
  const stored = goal ? goalTarget(goal.id, targetsFor(settings, month)) : 0
  const [name, setName] = useState(goal?.name ?? '')
  const [type, setType] = useState<SavingsGoal['type']>(goal?.type ?? 'savings')
  const [amount, setAmount] = useState(stored)
  const valid = name.trim() !== ''
  const save = () => {
    if (!valid) return
    if (goal) settings.updateGoal(goal.id, { name: name.trim() })
    const id = goal?.id ?? settings.addGoal(name.trim(), type)
    if (amount !== stored) useSettings.getState().setTargets(month, (t) => ({ ...t, goals: { ...t.goals, [id]: amount } }))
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
      <NameField value={name} onChange={setName} label="Nom de l'objectif" placeholder="Épargne de précaution, PEA…" />
      {!goal && (
        <>
          <Field label="Comptes">
            <div className="flex gap-2" role="group" aria-label="Comptes">
              {(
                [
                  ['savings', 'Épargne'],
                  ['investment', 'Placements'],
                ] as const
              ).map(([value, label]) => (
                <Button
                  key={value}
                  type="button"
                  variant={type === value ? 'secondary' : 'ghost'}
                  aria-pressed={type === value}
                  onClick={() => setType(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </Field>
        </>
      )}
      <AmountField month={month} value={amount} onChange={setAmount} inputRef={amountRef} />
      <FormActions
        editing={!!goal}
        valid={valid}
        onRemove={
          goal
            ? () => {
                removeWithUndo(`« ${goal.name} » supprimé`, () => settings.removeGoal(goal.id))
                onDone()
              }
            : undefined
        }
      />
    </form>
  )
}

