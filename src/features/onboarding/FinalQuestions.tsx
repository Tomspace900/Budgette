import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { Picker } from '@/components/Picker'
import { formatMonth, shiftMonth } from '@/domain/budgetMonth'
import { todayIso } from '@/domain/pace'
import {
  type Category,
  CATEGORY_GROUPS,
  type CategoryNature,
  cushionTarget,
  DEFAULT_SETTINGS,
  envelopeOf,
  envelopesOf,
  envelopesTarget,
  goalsOf,
  goalTarget,
  incomesOf,
  incomeTarget,
  isRequiredCategory,
  monthlyShare,
  natureOf,
} from '@/domain/settings'
import { cn } from '@/lib/utils'
import { useSettings } from '@/store/settings'
import { CushionLine } from './BudgetQuestions'
import { AddInline, ChoiceCard } from './parts'
import { useStartTargets } from './useStartTargets'

const NATURES = [
  { value: 'expense', label: 'Dépense' },
  { value: 'income', label: 'Revenu' },
  { value: 'savings', label: 'Épargne' },
]
const isStandard = (id: string) => DEFAULT_SETTINGS.categories.some((c) => c.id === id)

/** Les catégories standard à garder ou non, avec l'enveloppe de chaque dépense, et les siennes. */
export function CategoriesQuestion() {
  const settings = useSettings()
  const [nature, setNature] = useState<Exclude<CategoryNature, 'internal'>>('expense')
  const envelopes = envelopesOf(settings).map((e) => ({ value: e.id, label: e.name }))
  const rows = (natures: CategoryNature[]) => [
    ...DEFAULT_SETTINGS.categories
      .filter((d) => natures.includes(natureOf(d.id, DEFAULT_SETTINGS)))
      .map((d) => ({ category: settings.categories.find((c) => c.id === d.id) ?? d, kept: settings.categories.some((c) => c.id === d.id) })),
    ...settings.categories
      .filter((c) => !isStandard(c.id) && natures.includes(natureOf(c.id, settings)))
      .map((category) => ({ category, kept: true })),
  ]
  const toggle = (category: Category, kept: boolean) => {
    if (isRequiredCategory(category.id)) return
    if (kept) settings.removeCategory(category.id)
    else settings.addDefaultCategory(category.id)
  }
  return (
    <div className="space-y-6">
      {CATEGORY_GROUPS.map((group) => (
        <section key={group.title} className="space-y-2">
          <h2 className="text-sm font-medium">{group.title}</h2>
          {rows(group.natures).map(({ category, kept }) => (
            <div key={category.id} className={cn('flex min-h-12 items-center gap-2 rounded-xl border bg-card pr-2', kept && 'border-foreground/40')}>
              <button
                type="button"
                aria-pressed={kept}
                disabled={isRequiredCategory(category.id)}
                onClick={() => toggle(category, kept)}
                className="flex min-h-12 min-w-0 flex-1 items-center gap-3 px-3 text-left"
              >
                <span
                  aria-hidden
                  className={cn('grid size-8 shrink-0 place-items-center rounded-full border', kept ? 'bg-secondary' : 'border-dashed')}
                >
                  {kept ? <CategoryIcon category={category} className="size-4" /> : <Plus className="size-3.5 text-muted-foreground" />}
                </span>
                <span className={cn('min-w-0 flex-1 truncate', !kept && 'text-muted-foreground line-through')}>{category.name}</span>
              </button>
              {kept && natureOf(category.id, settings) === 'expense' && (
                <Picker
                  size="sm"
                  label={`Enveloppe de ${category.name}`}
                  value={envelopeOf(category.id, settings)}
                  onChange={(part) => settings.updateCategory(category.id, { part })}
                  options={envelopes}
                  className="w-24 shrink-0"
                />
              )}
            </div>
          ))}
        </section>
      ))}
      <AddInline
        label="Une autre catégorie"
        placeholder="Animaux"
        onAdd={(name) => {
          const id = settings.addCategory(name)
          if (nature !== 'expense') settings.updateCategory(id, { nature, part: undefined })
        }}
      >
        <Picker label="Nature" value={nature} onChange={(n) => setNature(n as typeof nature)} options={NATURES} className="h-10 w-32" />
      </AddInline>
    </div>
  )
}

/** Le mois de départ : ce mois-ci, un des deux précédents, ou un autre. */
export function StartQuestion() {
  const startMonth = useSettings((s) => s.startMonth)
  const setStartMonth = useSettings((s) => s.setStartMonth)
  const current = todayIso().slice(0, 7)
  const quick = [
    { month: current, label: 'Ce mois-ci' },
    { month: shiftMonth(current, -1), label: 'Le mois dernier' },
    { month: shiftMonth(current, -2), label: 'Il y a deux mois' },
  ]
  const others = Array.from({ length: 15 }, (_, i) => shiftMonth(current, 2 - i))
  const isQuick = quick.some((q) => q.month === startMonth)
  return (
    <div className="space-y-2">
      {quick.map((q) => (
        <ChoiceCard
          key={q.month}
          checked={startMonth === q.month}
          label={q.label}
          detail={formatMonth(q.month)}
          onToggle={() => setStartMonth(q.month)}
        />
      ))}
      <div className={cn('flex min-h-14 items-center gap-3 rounded-xl border bg-card px-4 py-2', !isQuick && 'border-foreground')}>
        <span className="flex-1 text-base">Un autre mois</span>
        <Picker
          label="Un autre mois"
          value={startMonth}
          onChange={setStartMonth}
          options={[...new Set([startMonth, ...others])].sort().reverse().map((m) => ({ value: m, label: formatMonth(m) }))}
          muted={isQuick}
          className="h-10 w-44"
        />
      </div>
    </div>
  )
}

/** Le budget saisi, en un coup d'œil, avant d'importer les relevés. */
export function ReadyQuestion() {
  const { settings, targets } = useStartTargets()
  const incomes = incomesOf(settings).reduce((s, i) => s + incomeTarget(i.id, targets), 0)
  const planned = settings.planned.reduce((s, p) => s + monthlyShare(p, targets), 0)
  const envelopes = envelopesTarget(settings, targets)
  const goals = goalsOf(settings).reduce((s, g) => s + goalTarget(g.id, targets), 0)
  const lines = [
    { label: 'Revenus prévus', cents: incomes, detail: `${incomesOf(settings).length} revenu${incomesOf(settings).length > 1 ? 's' : ''}` },
    { label: 'Dépenses prévues', cents: -planned, detail: `${settings.planned.length} dépense${settings.planned.length > 1 ? 's' : ''}` },
    { label: 'Quotidien', cents: -envelopes, detail: envelopesOf(settings).map((e) => e.name).join(', ') },
    { label: 'Épargne', cents: -goals, detail: goalsOf(settings).map((g) => g.name).join(', ') },
  ]
  return (
    <div className="space-y-4">
      <div className="divide-y rounded-xl border bg-card">
        {lines.map((line) => (
          <div key={line.label} className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="min-w-0">
              <span className="block text-base">{line.label}</span>
              <span className="block truncate text-xs text-muted-foreground">{line.detail}</span>
            </span>
            <Amount cents={line.cents} sign className={cn('text-base', line.cents > 0 && 'text-gain')} />
          </div>
        ))}
      </div>
      <CushionLine cents={cushionTarget(settings, targets)} />
      <p className="px-1 text-sm text-muted-foreground">
        {(settings.accounts ?? []).length} compte{(settings.accounts ?? []).length > 1 ? 's' : ''} ·{' '}
        {settings.categories.length} catégories · à partir de {formatMonth(settings.startMonth).toLowerCase()}
      </p>
    </div>
  )
}
