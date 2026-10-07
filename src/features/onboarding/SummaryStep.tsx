import { ACCOUNT_TYPE_LABEL, BANK_NAME } from '@/domain/accounts'
import { formatMonth } from '@/domain/budgetMonth'
import { keptCategories } from '@/domain/onboarding'
import { CATEGORY_GROUPS } from '@/domain/settings'
import { Section } from '@/features/settings/parts'
import { useOnboarding } from '@/store/onboarding'
import { Line, Totals } from './BudgetStep'

export function SummaryStep() {
  const draft = useOnboarding((s) => s.draft)
  const kept = keptCategories(draft)

  return (
    <div className="space-y-6">
      <Section title="Comptes">
        {draft.accounts.map((account) => (
          <div key={account.key} className="flex min-h-12 items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className="min-w-0 truncate">{account.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {BANK_NAME[account.bank]} · {ACCOUNT_TYPE_LABEL[account.type]}
            </span>
          </div>
        ))}
      </Section>

      <Section title="Catégories">
        {CATEGORY_GROUPS.map((group) => {
          const names = kept.filter((c) => group.natures.includes(c.nature)).map((c) => c.name)
          return (
            <div key={group.title} className="space-y-0.5 px-3 py-2.5 text-sm">
              <p>
                {group.title} <span className="text-muted-foreground">· {names.length}</span>
              </p>
              <p className="text-xs text-muted-foreground">{names.join(', ')}</p>
            </div>
          )
        })}
      </Section>

      <Totals draft={draft} />

      <dl className="space-y-1.5 rounded-xl border bg-card p-4 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">Nom</dt>
          <dd className="truncate">{draft.name.trim()}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">Départ</dt>
          <dd>{formatMonth(draft.startMonth)}</dd>
        </div>
        <Line label="Matelas d'urgence" cents={draft.livretFloor} />
      </dl>
    </div>
  )
}
