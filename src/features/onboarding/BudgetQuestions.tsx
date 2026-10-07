import { Amount } from '@/components/Amount'
import { MoneyInput } from '@/components/MoneyInput'
import { Picker } from '@/components/Picker'
import { PLANNED_PRESETS } from '@/domain/onboarding'
import {
  cushionTarget,
  envelopesOf,
  envelopeTarget,
  goalsOf,
  goalTarget,
  incomesOf,
  incomeTarget,
  monthlyShare,
  type PlannedExpense,
  referenceIncomeOf,
} from '@/domain/settings'
import { cn } from '@/lib/utils'
import { useSettings } from '@/store/settings'
import { AddInline, Chip, LineRow } from './parts'
import { useStartTargets } from './useStartTargets'

const PERIODS = [
  { value: 'monthly', label: 'Par mois' },
  { value: 'yearly', label: 'Par an' },
]
const GOAL_TYPE = { savings: 'Épargne', investment: 'Placement' } as const
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Le revenu de référence en grand, puis les autres revenus réguliers. */
export function IncomeQuestion() {
  const { settings, targets, change } = useStartTargets()
  const incomes = incomesOf(settings)
  const reference = referenceIncomeOf(settings)
  const setAmount = (id: string) => (amount: number) => change((t) => ({ ...t, incomes: { ...t.incomes, [id]: amount } }))
  return (
    <div className="space-y-3">
      {incomes.map((income) =>
        income.id === reference ? (
          <LineRow key={income.id}>
            <span className="min-w-0 flex-1 truncate text-base">{income.name}</span>
            <MoneyInput
              label={`${income.name} par mois`}
              tone="gain"
              value={incomeTarget(income.id, targets)}
              onChange={setAmount(income.id)}
              className="h-12 w-40 text-xl"
            />
          </LineRow>
        ) : (
          <LineRow key={income.id} removeLabel={`Retirer ${income.name}`} onRemove={() => settings.removeIncome(income.id)}>
            <span className="min-w-0 flex-1 truncate text-base">{income.name}</span>
            <MoneyInput label={`${income.name} par mois`} tone="gain" value={incomeTarget(income.id, targets)} onChange={setAmount(income.id)} />
          </LineRow>
        ),
      )}
      <AddInline
        label={incomes.length ? 'Un autre revenu régulier' : 'Ton salaire'}
        placeholder="Salaire"
        onAdd={(name) => {
          const id = settings.addIncome(name)
          if (reference === undefined) settings.setReferenceIncome(id)
        }}
      />
    </div>
  )
}

/** Les dépenses qui reviennent : celles qu'on propose, et les siennes. */
export function PlannedQuestion() {
  const planned = useSettings((s) => s.planned)
  const { addPlanned, removePlanned, setPlannedPeriod } = useSettings.getState()
  const add = (name: string, period: PlannedExpense['period']) => {
    const id = addPlanned(name)
    if (period === 'yearly') setPlannedPeriod(id, 'yearly')
  }
  const own = planned.filter((p) => !PLANNED_PRESETS.some((preset) => sameName(preset.name, p.name)))
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {PLANNED_PRESETS.map((preset) => {
          const existing = planned.find((p) => sameName(p.name, preset.name))
          return (
            <Chip
              key={preset.name}
              checked={!!existing}
              onToggle={() => (existing ? removePlanned(existing.id) : add(preset.name, preset.period))}
            >
              {preset.name}
            </Chip>
          )
        })}
        {own.map((p) => (
          <Chip key={p.id} checked onToggle={() => removePlanned(p.id)}>
            {p.name}
          </Chip>
        ))}
      </div>
      <AddInline label="Une autre dépense" placeholder="Salle de sport" onAdd={(name) => add(name, 'monthly')} />
    </div>
  )
}

/** Le montant de chaque dépense prévue, par mois ou par an. */
export function PlannedAmountsQuestion() {
  const { settings, targets, change } = useStartTargets()
  const total = settings.planned.reduce((s, p) => s + monthlyShare(p, targets), 0)
  return (
    <div className="space-y-3">
      {settings.planned.map((p) => (
        <LineRow key={p.id}>
          <span className="min-w-0 flex-1 basis-full truncate text-base sm:basis-0">{p.name}</span>
          <Picker
            label={`Périodicité de ${p.name}`}
            value={p.period ?? 'monthly'}
            onChange={(period) => settings.setPlannedPeriod(p.id, period as 'monthly' | 'yearly')}
            options={PERIODS}
            className="h-10 w-32"
          />
          <MoneyInput
            label={`${p.name} ${p.period === 'yearly' ? 'par an' : 'par mois'}`}
            value={targets.planned[p.id] ?? 0}
            onChange={(amount) => change((t) => ({ ...t, planned: { ...t.planned, [p.id]: amount } }))}
            className="h-10"
          />
        </LineRow>
      ))}
      <p className="flex justify-between px-1 text-sm text-muted-foreground">
        <span>Soit par mois</span>
        <Amount cents={total} />
      </p>
    </div>
  )
}

/** Le montant de chaque enveloppe du quotidien. */
export function EnvelopesQuestion() {
  const { settings, targets, change } = useStartTargets()
  return (
    <div className="space-y-3">
      {envelopesOf(settings).map((e) => (
        <LineRow key={e.id}>
          <span className="min-w-0 flex-1 truncate text-base">{e.name}</span>
          <MoneyInput
            label={`${e.name} par mois`}
            value={envelopeTarget(e.id, targets)}
            onChange={(amount) => change((t) => ({ ...t, envelopes: { ...t.envelopes, [e.id]: amount } }))}
            className="h-12 w-36 text-lg"
          />
        </LineRow>
      ))}
    </div>
  )
}

/** Ce qui est mis de côté chaque mois, le matelas gardé intact, et la marge qui reste. */
export function GoalsQuestion() {
  const { settings, targets, change } = useStartTargets()
  const cushion = cushionTarget(settings, targets)
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        {goalsOf(settings).map((g) => (
          <LineRow key={g.id}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base">{g.name}</span>
              <span className="block text-xs text-muted-foreground">{GOAL_TYPE[g.type]}</span>
            </span>
            <MoneyInput
              label={`${g.name} par mois`}
              value={goalTarget(g.id, targets)}
              onChange={(amount) => change((t) => ({ ...t, goals: { ...t.goals, [g.id]: amount } }))}
              className="h-12 w-36 text-lg"
            />
          </LineRow>
        ))}
      </div>
      <div className="space-y-3">
        <h2 className="text-base font-medium">Et combien garder intact sur tes livrets ?</h2>
        <LineRow>
          <span className="min-w-0 flex-1 truncate text-base">Matelas d'urgence</span>
          <MoneyInput label="Matelas d'urgence" value={settings.livretFloor} onChange={settings.setLivretFloor} className="h-12 w-36 text-lg" />
        </LineRow>
      </div>
      <CushionLine cents={cushion} />
    </div>
  )
}

/** Marge prévue : ce qui reste chaque mois une fois tout prévu. */
export function CushionLine({ cents }: { cents: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3 rounded-xl bg-secondary px-4 py-3">
      <span className="text-sm">Marge prévue chaque mois</span>
      <Amount cents={cents} className={cn('text-2xl font-medium', cents < 0 ? 'text-loss' : 'text-gain')} />
    </div>
  )
}
