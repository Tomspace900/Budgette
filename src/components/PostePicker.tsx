import { Banknote, CalendarClock, PiggyBank, TrendingUp, Wallet } from 'lucide-react'
import { Picker, type PickerOption } from '@/components/Picker'
import { type CategoryNature, goalsOf, incomesOf, NOT_PLANNED, type Settings } from '@/domain/settings'
import { cn } from '@/lib/utils'

const POSTE_ICONS = {
  income: Banknote,
  planned: CalendarClock,
  envelope: Wallet,
  savings: PiggyBank,
  investment: TrendingUp,
}

/** Icône d'un poste du budget, la même partout : revenu prévu, dépense prévue, enveloppe, objectif. */
export function PosteIcon({ kind, className }: { kind: keyof typeof POSTE_ICONS; className?: string }) {
  const Icon = POSTE_ICONS[kind]
  return <Icon className={cn('size-3.5 shrink-0 text-muted-foreground', className)} aria-hidden />
}

/**
 * Ligne du budget d'une opération ou d'une règle, selon la nature de sa catégorie : une dépense
 * va dans l'enveloppe de sa catégorie ou une dépense prévue, un revenu dans un revenu prévu ou
 * aucun, une opération d'épargne dans un objectif ou aucun. Rien pour un virement interne.
 */
export function PostePicker({
  nature,
  envelopeName,
  value,
  onChange,
  label,
  settings,
  extra = [],
}: {
  nature: CategoryNature
  /** Enveloppe de la catégorie d'une dépense. */
  envelopeName?: string
  value: string
  onChange: (value: string) => void
  label: string
  settings: Pick<Settings, 'planned' | 'incomes' | 'savingsGoals'>
  extra?: PickerOption[]
}) {
  const options: PickerOption[] =
    nature === 'expense'
      ? [
          { value: NOT_PLANNED, label: envelopeName ?? 'Enveloppe', icon: <PosteIcon kind="envelope" />, group: 'Enveloppe de la catégorie' },
          ...settings.planned.map((p) => ({ value: p.id, label: p.name, icon: <PosteIcon kind="planned" />, group: 'Dépenses prévues' })),
        ]
      : nature === 'income'
        ? [
            { value: NOT_PLANNED, label: 'Aucun : autre revenu' },
            ...incomesOf(settings).map((i) => ({ value: i.id, label: i.name, icon: <PosteIcon kind="income" />, group: 'Revenus prévus' })),
          ]
        : [
            { value: NOT_PLANNED, label: 'Aucun objectif' },
            ...goalsOf(settings).map((g) => ({ value: g.id, label: g.name, icon: <PosteIcon kind={g.type} />, group: "Objectifs d'épargne" })),
          ]
  return <Picker label={label} value={value} onChange={onChange} className="h-10 w-full" options={[...options, ...extra]} />
}
