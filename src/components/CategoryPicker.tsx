import { CategoryIcon } from '@/components/CategoryIcon'
import { Picker, type PickerOption } from '@/components/Picker'
import { CATEGORY_GROUPS, type Category, natureOf } from '@/domain/settings'
import { useSettings } from '@/store/settings'

/**
 * Choix d'une catégorie, groupées par nature. `before` et `after` ajoutent des choix propres à
 * l'écran : « Toutes », « Revenir à l'automatique », une catégorie proposée par Gemini…
 * Pour une opération (`amount`), seules les catégories de son sens : un débit ne va pas en revenu ;
 * un crédit va en revenu, et en dépense seulement comme remboursement, proposé en dernier.
 */
export function CategoryPicker({
  value,
  onChange,
  label,
  before = [],
  after = [],
  size,
  className,
  muted,
  amount,
}: {
  value: string
  onChange: (id: string) => void
  label: string
  before?: PickerOption[]
  after?: PickerOption[]
  size?: 'sm' | 'md' | 'chip'
  className?: string
  muted?: boolean
  /** Montant de l'opération classée : décide des catégories proposées. */
  amount?: number
}) {
  const categories = useSettings((s) => s.categories)
  const option = (c: Category, group?: string): PickerOption => ({
    value: c.id,
    label: c.name,
    icon: <CategoryIcon category={c} />,
    group,
  })
  const groups =
    amount === undefined
      ? CATEGORY_GROUPS
      : amount < 0
        ? CATEGORY_GROUPS.filter((g) => !g.natures.includes('income'))
        : [
            ...CATEGORY_GROUPS.filter((g) => !g.natures.includes('expense')),
            { title: "Remboursement d'une dépense", natures: ['expense' as const] },
          ]
  const listed = groups.flatMap((g) =>
    categories.filter((c) => g.natures.includes(natureOf(c.id, { categories }))).map((c) => option(c, g.title)),
  )
  // La catégorie en place reste choisissable, même d'un autre sens.
  const current = categories.find((c) => c.id === value)
  const options: PickerOption[] = [
    ...before,
    ...(current && !listed.some((o) => o.value === value) ? [option(current)] : []),
    ...listed,
    ...after,
  ]
  return (
    <Picker
      value={value}
      onChange={onChange}
      options={options}
      label={label}
      size={size}
      className={className}
      muted={muted}
    />
  )
}

