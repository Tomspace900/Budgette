import { BANK_DOT } from '@/domain/accounts'
import { shiftMonth } from '@/domain/budgetMonth'
import { ACCOUNT_PRESETS, PLANNED_PRESETS } from '@/domain/onboarding'
import { todayIso } from '@/domain/pace'
import { DEFAULT_SETTINGS, isRequiredCategory, type PlannedExpense } from '@/domain/settings'
import { cn } from '@/lib/utils'
import { useSettings } from '@/store/settings'
import { Chip } from './parts'

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

function Chips({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>
}

/** Les comptes que chaque banque décrit : coché, le compte existe ; décoché, il est retiré. */
export function AccountSuggestions() {
  const accounts = useSettings((s) => s.accounts) ?? []
  const { addAccount, removeAccount } = useSettings.getState()
  return (
    <Chips>
      {ACCOUNT_PRESETS.flatMap(({ bank, accounts: presets }) =>
        presets.map((preset) => {
          const existing = accounts.find((a) => a.bank === bank && a.type === preset.type)
          return (
            <Chip
              key={`${bank}:${preset.type}`}
              checked={!!existing}
              onToggle={() => (existing ? removeAccount(existing.id) : addAccount({ bank, ...preset }))}
            >
              <span aria-hidden className={cn('size-2 rounded-full', BANK_DOT[bank], existing && 'ring-1 ring-background')} />
              {existing?.name ?? preset.name}
            </Chip>
          )
        }),
      )}
    </Chips>
  )
}

/** Les dépenses qui reviennent le plus souvent, avec leur périodicité habituelle. */
export function PlannedSuggestions() {
  const planned = useSettings((s) => s.planned)
  const { addPlanned, removePlanned, setPlannedPeriod } = useSettings.getState()
  const add = (name: string, period: PlannedExpense['period']) => {
    const id = addPlanned(name)
    if (period === 'yearly') setPlannedPeriod(id, 'yearly')
  }
  return (
    <Chips>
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
    </Chips>
  )
}

/** Les catégories standard : décochée, une catégorie est retirée ; recochée, elle revient à sa place. */
export function CategorySuggestions() {
  const categories = useSettings((s) => s.categories)
  const { removeCategory, addDefaultCategory } = useSettings.getState()
  return (
    <Chips>
      {DEFAULT_SETTINGS.categories
        .filter((c) => !isRequiredCategory(c.id))
        .map((standard) => {
          const kept = categories.find((c) => c.id === standard.id)
          return (
            <Chip
              key={standard.id}
              checked={!!kept}
              onToggle={() => (kept ? removeCategory(standard.id) : addDefaultCategory(standard.id))}
            >
              {kept?.name ?? standard.name}
            </Chip>
          )
        })}
    </Chips>
  )
}

/** Les mois de départ les plus courants ; tout autre mois se choisit juste en dessous. */
export function StartSuggestions() {
  const startMonth = useSettings((s) => s.startMonth)
  const setStartMonth = useSettings((s) => s.setStartMonth)
  const current = todayIso().slice(0, 7)
  const quick = [
    { month: current, label: 'Ce mois-ci' },
    { month: shiftMonth(current, -1), label: 'Le mois dernier' },
    { month: shiftMonth(current, -2), label: 'Il y a deux mois' },
  ]
  return (
    <Chips>
      {quick.map((q) => (
        <Chip key={q.month} single checked={startMonth === q.month} onToggle={() => setStartMonth(q.month)}>
          {q.label}
        </Chip>
      ))}
    </Chips>
  )
}
