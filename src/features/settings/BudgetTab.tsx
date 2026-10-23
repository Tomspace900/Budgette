import { Plus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { Amount } from '@/components/Amount'
import { inputClass, MoneyInput } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { SwipeTabs } from '@/components/SwipeTabs'
import { Button } from '@/components/ui/button'
import { formatPeriod } from '@/domain/budgetMonth'
import { monthsOf } from '@/domain/months'
import { todayIso } from '@/domain/pace'
import {
  budgetPeriods,
  cushionTarget,
  type Envelope,
  envelopeOf,
  envelopesIn,
  envelopesOf,
  envelopesTarget,
  envelopeTarget,
  type ExpectedIncome,
  goalsIn,
  goalsOf,
  goalTarget,
  incomesIn,
  incomesOf,
  incomeTarget,
  lastTarget,
  type LineKind,
  monthlyShare,
  natureOf,
  type PlannedExpense,
  plannedIn,
  referenceIncomeOf,
  type SavingsGoal,
  type Settings,
  type Targets,
  targetsFor,
  periodAt,
} from '@/domain/settings'
import { useProjection } from '@/features/savings/useProjection'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { removeWithUndo, useSettings } from '@/store/settings'
import { BudgetPeriodSection, NewBudgetPanel } from './BudgetsPanel'
import { AddRow, Field, ListRow, PosteIcon, Section } from './parts'

/** Volet ouvert : un poste existant, ou `null` pour en créer un. */
type Edit =
  | { kind: 'income'; item: ExpectedIncome | null }
  | { kind: 'planned'; item: PlannedExpense | null }
  | { kind: 'envelope'; item: Envelope | null }
  | { kind: 'goal'; item: SavingsGoal | null }

/** Valeur « nouvelle ligne » de la liste des lignes à reprendre. */
const NEW = 'new'

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`
/** Quelques noms, puis le nombre des autres. */
const names = (list: string[], max = 3) =>
  list.length <= max ? list.join(', ') : `${list.slice(0, max).join(', ')} +${list.length - max}`

/**
 * Un budget : quatre listes de postes, chacun avec sa cible, puis la marge. Un poste s'ouvre dans
 * son volet, montant prêt à être retapé ; il vaut pour toute la période du budget.
 */
export function BudgetTab() {
  const settings = useSettings()
  const transactions = useLedger((s) => s.transactions)
  const current = todayIso().slice(0, 7)
  const dataMonths = monthsOf(transactions)
  const periods = budgetPeriods(settings)
  // Le budget en cours, sauf un autre choisi dans la rangée ou tout juste ajouté ; l'onglet rouvert
  // revient au budget en cours.
  const [shownFrom, setShownFrom] = useState<string>()
  const [budgetsOpen, setBudgetsOpen] = useState(false)
  const period = periods.find((p) => p.from === shownFrom) ?? periodAt(periods, current)
  // Premier mois du budget affiché ; sans budget, un montant saisi en commence un ce mois-ci, avec
  // les lignes (à zéro) des cibles d'avant.
  const month = period?.from ?? current
  const targets = period?.targets ?? targetsFor(settings, month)
  // Un badge par budget, du plus ancien au plus récent ; sans budget, un seul qui le dit.
  const tabs = periods.length
    ? periods.map((p) => ({ id: p.from, label: formatPeriod(p.from, p.to, true) }))
    : [{ id: month, label: 'Aucun budget' }]

  const [edit, setEdit] = useState<Edit | null>(null)
  const [open, setOpen] = useState(false)
  // Un poste existant s'ouvre sur son montant ; un nouveau, sur son nom.
  const amountRef = useRef<HTMLInputElement>(null)
  // Volet d'une ligne absente du budget affiché : une nouvelle, ou une existante reprise. Fixé à
  // l'ouverture : une ligne retirée ne change pas le volet pendant qu'il se ferme.
  const [adding, setAdding] = useState(false)
  const openEdit = (value: Edit) => {
    setEdit(value)
    setAdding(!value.item)
    setOpen(true)
  }

  // Les lignes et les enveloppes du budget affiché seulement.
  const incomes = incomesIn(settings, targets)
  const plannedList = plannedIn(settings, targets)
  const envelopes = envelopesIn(settings, targets)
  const goals = goalsIn(settings, targets)
  const reference = referenceIncomeOf(settings)
  const incomeTotal = incomes.reduce((s, i) => s + incomeTarget(i.id, targets), 0)
  const plannedTotal = plannedList.reduce((s, p) => s + monthlyShare(p, targets), 0)
  const envelopeTotal = envelopesTarget(settings, targets)
  const goalTotal = goals.reduce((s, g) => s + goalTarget(g.id, targets), 0)
  const cushion = cushionTarget(settings, targets)

  const rulesOf = (id: string) => settings.rules.filter((r) => r.plannedId === id).length
  const categoriesOf = (keep: (id: string) => boolean) =>
    settings.categories.filter((c) => keep(c.id)).map((c) => c.name)
  const isExpense = (id: string) => natureOf(id, settings) === 'expense'

  const outside = !edit
    ? []
    : {
        income: incomesOf(settings).filter((i) => !incomes.includes(i)),
        planned: settings.planned.filter((p) => !plannedList.includes(p)),
        envelope: envelopesOf(settings).filter((e) => !envelopes.includes(e)),
        goal: goalsOf(settings).filter((g) => !goals.includes(g)),
      }[edit.kind]

  return (
    <>
      <SwipeTabs
        label="Budgets"
        tabs={tabs}
        value={month}
        onChange={setShownFrom}
        scrollable
        className="space-y-6"
        end={
          periods.length > 0 && (
            <button
              type="button"
              aria-label="Nouveau budget"
              onClick={() => setBudgetsOpen(true)}
              className="grid size-[42px] flex-none place-items-center rounded-xl border bg-card text-muted-foreground transition-colors hover:text-foreground active:scale-[0.97]"
            >
              <Plus className="size-4" aria-hidden />
            </button>
          )
        }
      >
        <div className="space-y-6">
          <Section title="Revenus prévus" action={<Total cents={incomeTotal} gain />}>
            {incomes.map((income) => {
              const detail = [income.id === reference ? 'Par défaut' : '', plural(rulesOf(income.id), 'règle')]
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
            {plannedList.map((planned) => {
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
              const fed = categoriesOf((id) => isExpense(id) && envelopeOf(id, settings, targets) === envelope.id)
              return (
                <PosteRow
                  key={envelope.id}
                  kind="envelope"
                  name={envelope.name}
                  detail={[envelope.id === targets.defaultEnvelope ? 'Par défaut' : '', fed.length ? names(fed) : 'Aucune catégorie']
                    .filter(Boolean)
                    .join(' · ')}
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

          {period && (
            <BudgetPeriodSection
              key={period.from}
              period={period}
              running={period === periodAt(periods, current)}
              current={current}
              dataMonths={dataMonths}
              onMoved={setShownFrom}
              onRemoved={() => setShownFrom(undefined)}
            />
          )}
        </div>
      </SwipeTabs>

      <NewBudgetPanel
        open={budgetsOpen}
        onClose={() => setBudgetsOpen(false)}
        current={current}
        dataMonths={dataMonths}
        onAdded={(from) => {
          setShownFrom(from)
          setBudgetsOpen(false)
        }}
      />

      <Panel
        open={open}
        onClose={() => setOpen(false)}
        title={panelTitle(edit, adding)}
        initialFocus={edit?.item ? amountRef : undefined}
      >
        {adding && outside.length > 0 && (
          <div className="px-4 pt-4">
            <Picker
              label="Ligne à ajouter"
              value={edit?.item?.id ?? NEW}
              onChange={(id) => edit && setEdit({ ...edit, item: outside.find((l) => l.id === id) ?? null } as Edit)}
              options={[
                { value: NEW, label: panelTitle(edit, true) },
                ...outside.map((l) => ({ value: l.id, label: l.name })),
              ]}
              className="w-full"
            />
          </div>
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
    </>
  )
}

/** Titre du volet : le nom de la ligne, ou « Nouvelle … » pour en ajouter une au budget. */
function panelTitle(edit: Edit | null, adding: boolean): string {
  if (!edit) return ''
  if (edit.item && !adding) return edit.item.name
  return {
    income: 'Nouveau revenu prévu',
    planned: 'Nouvelle dépense prévue',
    envelope: 'Nouvelle enveloppe',
    goal: "Nouvel objectif d'épargne",
  }[edit.kind]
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
  const invested = goalsIn(settings, targets)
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

function FormActions({
  editing,
  valid,
  onRemove,
  removeLabel = 'Supprimer',
}: {
  editing: boolean
  valid: boolean
  onRemove?: () => void
  removeLabel?: string
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 pt-2">
      <Button type="submit" disabled={!valid}>
        {editing ? 'Enregistrer' : 'Ajouter'}
      </Button>
      {onRemove && (
        <Button type="button" variant="ghost" className="ml-auto text-loss" onClick={onRemove}>
          <Trash2 /> {removeLabel}
        </Button>
      )}
    </div>
  )
}

/**
 * Une ligne du budget affiché se retire de ce budget seulement ; quand plus aucun budget ne la
 * porte, elle est supprimée (`removeLine`).
 */
function LineActions({
  kind,
  line,
  feminine,
  month,
  valid,
  onDone,
  fixed,
}: {
  kind: LineKind
  /** `null` pour une ligne pas encore dans ce budget. */
  line: { id: string; name: string } | null
  feminine?: boolean
  month: string
  valid: boolean
  onDone: () => void
  /** Ne se retire pas (l'enveloppe par défaut). */
  fixed?: boolean
}) {
  const settings = useSettings()
  if (!line) return <FormActions editing={false} valid={valid} />
  if (fixed) return <FormActions editing valid={valid} />
  // Le budget d'où viennent les cibles affichées.
  const from = settings.targetHistory.findLast((h) => h.from <= month)?.from ?? month
  return (
    <FormActions
      editing
      valid={valid}
      removeLabel="Retirer de ce budget"
      onRemove={() => {
        const done = `retiré${feminine ? 'e' : ''} de ce budget`
        removeWithUndo(`« ${line.name} » ${done}`, () => settings.removeLine(kind, line.id, from))
        onDone()
      }}
    />
  )
}

/**
 * Une ligne dans le volet : déjà dans le budget du mois, à son montant ; reprise d'un autre budget,
 * au montant du plus récent qui la porte ; nouvelle, à zéro.
 */
function lineState(settings: Settings, kind: LineKind, id: string | undefined, month: string) {
  const targets = targetsFor(settings, month)[kind]
  const inBudget = id !== undefined && Object.hasOwn(targets, id)
  const stored = id === undefined ? 0 : inBudget ? targets[id] : lastTarget(settings, kind, id)
  return { inBudget, stored }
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

/** Montant prévu d'un poste, pour toute la période du budget affiché. */
function AmountField({
  value,
  onChange,
  yearly,
  inputRef,
}: {
  value: number
  onChange: (v: number) => void
  yearly?: boolean
  inputRef: AmountRef
}) {
  return (
    <Field label={yearly ? 'Montant prévu par an' : 'Montant prévu par mois'}>
      <MoneyInput ref={inputRef} value={value} onChange={onChange} label="Montant prévu" className="h-10 w-full text-base" />
    </Field>
  )
}

/** Un revenu prévu : son nom et s'il est le revenu par défaut ; les règles y rattachent les opérations. */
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
  const { inBudget, stored } = lineState(settings, 'incomes', income?.id, month)
  const [name, setName] = useState(income?.name ?? '')
  const [amount, setAmount] = useState(stored)
  const [reference, setReference] = useState(!!income && referenceIncomeOf(settings) === income.id)
  const valid = name.trim() !== ''
  const save = () => {
    if (!valid) return
    const state = useSettings.getState()
    const id = income?.id ?? state.addIncome(name.trim())
    if (income) state.renameIncome(id, name.trim())
    // Une ligne créée ou reprise rejoint le budget affiché, et lui seul, même à zéro.
    if (!inBudget || amount !== stored) state.setTargets(month, (t) => ({ ...t, incomes: { ...t.incomes, [id]: amount } }))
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
      <AmountField value={amount} onChange={setAmount} inputRef={amountRef} />
      <Field label="Revenu par défaut">
        <div className="flex gap-2" role="group" aria-label="Revenu par défaut">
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
      <LineActions kind="incomes" line={inBudget ? income : null} month={month} valid={valid} onDone={onDone} />
    </form>
  )
}

/**
 * Une enveloppe du budget : son nom, son montant et si elle est l'enveloppe par défaut, qui reçoit
 * les catégories sans enveloppe ; chaque catégorie de dépense choisit la sienne (onglet
 * Catégories). Retirée du budget, ses catégories y vont dans l'enveloppe par défaut, qui ne se
 * retire pas.
 */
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
  const { inBudget, stored } = lineState(settings, 'envelopes', envelope?.id, month)
  const current = targetsFor(settings, month).defaultEnvelope
  const isDefault = !!envelope && current === envelope.id
  const [name, setName] = useState(envelope?.name ?? '')
  const [amount, setAmount] = useState(stored)
  const [byDefault, setByDefault] = useState(isDefault)
  const valid = name.trim() !== ''
  const save = () => {
    if (!valid) return
    const state = useSettings.getState()
    const id = envelope?.id ?? state.addEnvelope(name.trim())
    if (envelope) state.renameEnvelope(id, name.trim())
    // Une enveloppe créée ou reprise rejoint le budget affiché, et lui seul, même à zéro.
    if (!inBudget || amount !== stored) state.setTargets(month, (t) => ({ ...t, envelopes: { ...t.envelopes, [id]: amount } }))
    if (byDefault && !isDefault) state.setTargets(month, (t) => ({ ...t, defaultEnvelope: id }))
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
      <AmountField value={amount} onChange={setAmount} inputRef={amountRef} />
      <Field label="Enveloppe par défaut">
        <div className="flex gap-2" role="group" aria-label="Enveloppe par défaut">
          {(
            [
              [true, 'Oui'],
              [false, 'Non'],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={label}
              type="button"
              variant={byDefault === value ? 'secondary' : 'ghost'}
              aria-pressed={byDefault === value}
              // L'enveloppe par défaut se change en en désignant une autre : elle ne la quitte pas seule.
              disabled={!value && isDefault}
              onClick={() => setByDefault(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </Field>
      <LineActions kind="envelopes" line={inBudget ? envelope : null} feminine month={month} valid={valid} onDone={onDone} fixed={isDefault} />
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
  const { inBudget, stored } = lineState(settings, 'planned', planned?.id, month)
  const [name, setName] = useState(planned?.name ?? '')
  const [period, setPeriod] = useState(planned?.period ?? 'monthly')
  const [amount, setAmount] = useState(stored)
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
    const current = targetsFor(useSettings.getState(), month).planned[id] ?? 0
    if (!inBudget || amount !== current) state.setTargets(month, (t) => ({ ...t, planned: { ...t.planned, [id]: amount } }))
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
      <AmountField value={amount} onChange={setAmount} yearly={yearly} inputRef={amountRef} />
      <LineActions kind="planned" line={inBudget ? planned : null} feminine month={month} valid={valid} onDone={onDone} />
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
  const { inBudget, stored } = lineState(settings, 'goals', goal?.id, month)
  const [name, setName] = useState(goal?.name ?? '')
  const [type, setType] = useState<SavingsGoal['type']>(goal?.type ?? 'savings')
  const [amount, setAmount] = useState(stored)
  const valid = name.trim() !== ''
  const save = () => {
    if (!valid) return
    if (goal) settings.updateGoal(goal.id, { name: name.trim() })
    const id = goal?.id ?? settings.addGoal(name.trim(), type)
    if (!inBudget || amount !== stored) {
      useSettings.getState().setTargets(month, (t) => ({ ...t, goals: { ...t.goals, [id]: amount } }))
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
      <AmountField value={amount} onChange={setAmount} inputRef={amountRef} />
      <LineActions kind="goals" line={inBudget ? goal : null} month={month} valid={valid} onDone={onDone} />
    </form>
  )
}

