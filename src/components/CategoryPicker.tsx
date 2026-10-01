import { CategoryIcon } from '@/components/CategoryIcon'
import { Picker, type PickerOption } from '@/components/Picker'
import type { Category } from '@/domain/settings'
import { useSettings } from '@/store/settings'

/**
 * Choix d'une catégorie, et au besoin d'une dépense prévue (affichée avec l'icône de sa
 * catégorie). `before` et `after` ajoutent des choix propres à l'écran : « Toutes », « Revenir
 * aux règles », une catégorie proposée par Gemini…
 */
export function CategoryPicker({
  value,
  onChange,
  label,
  withLines,
  before = [],
  after = [],
  size,
  className,
  muted,
}: {
  value: string
  onChange: (id: string) => void
  label: string
  withLines?: boolean
  before?: PickerOption[]
  after?: PickerOption[]
  size?: 'sm' | 'md' | 'chip'
  className?: string
  muted?: boolean
}) {
  const categories = useSettings((s) => s.categories)
  const lines = useSettings((s) => s.lines)
  const icon = (category: Category | undefined) => <CategoryIcon category={category} />
  const options: PickerOption[] = [
    ...before,
    ...categories.map((c) => ({
      value: c.id,
      label: c.name,
      icon: icon(c),
      group: withLines ? 'Catégories' : undefined,
    })),
    ...(withLines
      ? lines.map((l) => ({
          value: l.id,
          label: l.name,
          icon: icon(categories.find((c) => c.id === l.categoryId)),
          group: 'Dépenses prévues',
        }))
      : []),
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

