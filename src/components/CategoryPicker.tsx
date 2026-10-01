import { CategoryIcon } from '@/components/CategoryIcon'
import { Picker, type PickerOption } from '@/components/Picker'
import { CATEGORY_GROUPS, type Category, natureOf } from '@/domain/settings'
import { useSettings } from '@/store/settings'

/**
 * Choix d'une catégorie, toutes catégories confondues, groupées par nature. `before` et `after`
 * ajoutent des choix propres à l'écran : « Toutes », « Revenir à l'automatique », une catégorie
 * proposée par Gemini…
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
}: {
  value: string
  onChange: (id: string) => void
  label: string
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
    ...CATEGORY_GROUPS.flatMap((g) =>
      categories.filter((c) => g.natures.includes(natureOf(c.id, { categories }))).map((c) => option(c, g.title)),
    ),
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

