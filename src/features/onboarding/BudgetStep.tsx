import { Amount } from '@/components/Amount'
import { MoneyInput } from '@/components/MoneyInput'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { type DraftGoal, type DraftPlanned, draftTotals, type OnboardingDraft } from '@/domain/onboarding'
import { AddRow, Section } from '@/features/settings/parts'
import { cn } from '@/lib/utils'
import { useOnboarding } from '@/store/onboarding'
import { patchById, uid } from './lists'
import { Row, TextInput } from './parts'

const PERIODS = [
  { value: 'monthly', label: 'Mensuelle' },
  { value: 'yearly', label: 'Annuelle' },
]
const GOAL_TYPES = [
  { value: 'savings', label: 'Épargne' },
  { value: 'investment', label: 'Placement' },
]

export function BudgetStep() {
  const draft = useOnboarding((s) => s.draft)
  const update = useOnboarding((s) => s.update)
  const { incomes, planned, envelopes, goals, accounts } = draft
  const reference = (incomes.find((i) => i.id === draft.referenceIncome) ?? incomes[0])?.id
  // Un livret ou un placement choisit son objectif quand son type en a plusieurs.
  const choosing = accounts.filter((a) => a.type !== 'current' && goals.filter((g) => g.type === a.type).length > 1)

  return (
    <div className="space-y-6">
      <Section title="Revenus prévus">
        {incomes.map((income) => (
          <Row
            key={income.id}
            removeLabel={`Retirer ${income.name || 'ce revenu'}`}
            onRemove={() => update((d) => ({ ...d, incomes: d.incomes.filter((i) => i.id !== income.id) }))}
          >
            <TextInput
              label="Nom du revenu"
              placeholder="Salaire"
              value={income.name}
              onChange={(name) => update((d) => ({ ...d, incomes: patchById(d.incomes, income.id, { name }) }))}
            />
            {incomes.length > 1 && (
              <Button
                type="button"
                size="sm"
                variant={income.id === reference ? 'secondary' : 'ghost'}
                aria-pressed={income.id === reference}
                onClick={() => update((d) => ({ ...d, referenceIncome: income.id }))}
              >
                Référence
              </Button>
            )}
            <MoneyInput
              label={`Montant de ${income.name || 'ce revenu'} par mois`}
              tone="gain"
              value={income.amount}
              onChange={(amount) => update((d) => ({ ...d, incomes: patchById(d.incomes, income.id, { amount }) }))}
            />
          </Row>
        ))}
        <AddRow
          label="Nouveau revenu prévu"
          onClick={() => update((d) => ({ ...d, incomes: [...d.incomes, { id: uid(), name: '', amount: 0 }] }))}
        />
      </Section>

      <Section title="Dépenses prévues">
        {planned.map((line) => (
          <Row
            key={line.id}
            removeLabel={`Retirer ${line.name || 'cette dépense'}`}
            onRemove={() => update((d) => ({ ...d, planned: d.planned.filter((p) => p.id !== line.id) }))}
          >
            <TextInput
              label="Nom de la dépense"
              placeholder="Loyer"
              value={line.name}
              onChange={(name) => update((d) => ({ ...d, planned: patchById(d.planned, line.id, { name }) }))}
              className="basis-full sm:basis-40"
            />
            <Picker
              label={`Périodicité de ${line.name || 'cette dépense'}`}
              value={line.period}
              onChange={(value) => {
                const period = value as DraftPlanned['period']
                if (period === line.period) return
                // Sa part mensuelle ne bouge pas : un montant par mois devient un montant par an.
                const amount = period === 'yearly' ? line.amount * 12 : Math.round(line.amount / 12)
                update((d) => ({ ...d, planned: patchById(d.planned, line.id, { period, amount }) }))
              }}
              options={PERIODS}
              className="flex-1 sm:w-32 sm:flex-none"
            />
            <MoneyInput
              label={`Montant de ${line.name || 'cette dépense'} ${line.period === 'yearly' ? 'par an' : 'par mois'}`}
              value={line.amount}
              onChange={(amount) => update((d) => ({ ...d, planned: patchById(d.planned, line.id, { amount }) }))}
            />
          </Row>
        ))}
        <AddRow
          label="Nouvelle dépense prévue"
          onClick={() =>
            update((d) => ({ ...d, planned: [...d.planned, { id: uid(), name: '', period: 'monthly', amount: 0 }] }))
          }
        />
      </Section>

      <Section title="Enveloppes">
        {envelopes.map((envelope) => (
          <Row key={envelope.id}>
            <span className="min-w-0 flex-1 truncate text-sm">{envelope.name}</span>
            <MoneyInput
              label={`Montant de ${envelope.name} par mois`}
              value={envelope.amount}
              onChange={(amount) => update((d) => ({ ...d, envelopes: patchById(d.envelopes, envelope.id, { amount }) }))}
            />
          </Row>
        ))}
      </Section>

      <Section title="Objectifs d'épargne">
        {goals.map((goal) => (
          <Row
            key={goal.id}
            removeLabel={`Retirer ${goal.name || 'cet objectif'}`}
            onRemove={() => update((d) => ({ ...d, goals: d.goals.filter((g) => g.id !== goal.id) }))}
          >
            <TextInput
              label="Nom de l'objectif"
              placeholder="Épargne de précaution"
              value={goal.name}
              onChange={(name) => update((d) => ({ ...d, goals: patchById(d.goals, goal.id, { name }) }))}
              className="basis-full sm:basis-40"
            />
            <Picker
              label={`Type de ${goal.name || 'cet objectif'}`}
              value={goal.type}
              onChange={(type) => update((d) => ({ ...d, goals: patchById(d.goals, goal.id, { type: type as DraftGoal['type'] }) }))}
              options={GOAL_TYPES}
              className="flex-1 sm:w-32 sm:flex-none"
            />
            <MoneyInput
              label={`Montant de ${goal.name || 'cet objectif'} par mois`}
              value={goal.amount}
              onChange={(amount) => update((d) => ({ ...d, goals: patchById(d.goals, goal.id, { amount }) }))}
            />
          </Row>
        ))}
        <AddRow
          label="Nouvel objectif"
          onClick={() =>
            update((d) => ({ ...d, goals: [...d.goals, { id: uid(), name: '', type: 'savings', amount: 0 }] }))
          }
        />
      </Section>

      {choosing.length > 0 && (
        <Section title="Objectif de chaque compte">
          {choosing.map((account) => {
            const options = goals.filter((g) => g.type === account.type).map((g) => ({ value: g.id, label: g.name || 'Sans nom' }))
            return (
              <Row key={account.key}>
                <span className="min-w-0 flex-1 truncate text-sm">{account.name}</span>
                <Picker
                  label={`Objectif de ${account.name}`}
                  value={options.some((o) => o.value === account.goal) ? account.goal! : options[0].value}
                  onChange={(goal) =>
                    update((d) => ({ ...d, accounts: d.accounts.map((a) => (a.key === account.key ? { ...a, goal } : a)) }))
                  }
                  options={options}
                  className="w-48"
                />
              </Row>
            )
          })}
        </Section>
      )}

      <Totals draft={draft} />
    </div>
  )
}

/** Totaux par mois du budget saisi, jusqu'à la marge prévue. */
export function Totals({ draft }: { draft: OnboardingDraft }) {
  const totals = draftTotals(draft)
  return (
    <dl className="space-y-1.5 rounded-xl border bg-card p-4 text-sm">
      <Line label="Revenus prévus" cents={totals.incomes} />
      <Line label="Dépenses prévues" cents={-totals.planned} />
      <Line label="Enveloppes" cents={-totals.envelopes} />
      <Line label="Objectifs d'épargne" cents={-totals.goals} />
      <div className="flex items-baseline justify-between gap-3 border-t pt-2 font-medium">
        <dt>Marge prévue</dt>
        <dd>
          <Amount cents={totals.cushion} className={cn('text-base', totals.cushion < 0 ? 'text-loss' : 'text-gain')} />
        </dd>
      </div>
    </dl>
  )
}

export function Line({ label, cents }: { label: string; cents: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>
        <Amount cents={cents} />
      </dd>
    </div>
  )
}
