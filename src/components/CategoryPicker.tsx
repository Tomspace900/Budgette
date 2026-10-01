import { CategoryIcon } from '@/components/CategoryIcon'
import { Picker, type PickerOption } from '@/components/Picker'
import { type Category, isSystemCategory } from '@/domain/settings'
import { useSettings } from '@/store/settings'

/**
 * Choix d'une catégorie. Les catégories système (Salaire, Virement interne…) ne se choisissent
 * pas pour classer une opération ; `withSystem` les ajoute, pour filtrer. `before` et `after`
 * ajoutent des choix propres à l'écran : « Toutes », « Revenir aux règles », une catégorie
 * proposée par Gemini…
 */
export function CategoryPicker({
  value,
  onChange,
  label,
  withSystem,
  before = [],
  after = [],
  size,
  className,
  muted,
}: {
  value: string
  onChange: (id: string) => void
  label: string
  withSystem?: boolean
  before?: PickerOption[]
  after?: PickerOption[]
  size?: 'sm' | 'md' | 'chip'
  className?: string
  muted?: boolean
}) {
  const categories = useSettings((s) => s.categories)
  const option = (c: Category, group?: string): PickerOption => ({
    value: c.id,
    label: c.name,
    icon: <CategoryIcon category={c} />,
    group,
  })
  const options: PickerOption[] = [
    ...before,
    ...categories.filter((c) => !isSystemCategory(c.id) && c.nature !== 'income').map((c) => option(c, 'Dépenses')),
    ...categories.filter((c) => c.nature === 'income').map((c) => option(c, 'Autres revenus')),
    ...(withSystem ? categories.filter((c) => isSystemCategory(c.id)).map((c) => option(c, 'Salaire, épargne, virements')) : []),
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

