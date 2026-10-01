import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { CategoryIcon, ICON_COMPONENTS } from '@/components/CategoryIcon'
import { inputClass } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Button } from '@/components/ui/button'
import {
  CATEGORY_COLORS,
  CATEGORY_ICONS,
  type CategoryColor,
  type CategoryIcon as IconName,
  categoryColor,
  categoryStyle,
} from '@/domain/categoryStyle'
import { type Category, isSystemCategory } from '@/domain/settings'
import { cn } from '@/lib/utils'
import { removeWithUndo, useSettings } from '@/store/settings'
import { AddRow, Field, ListRow, Section } from './parts'

export function CategoriesTab() {
  const categories = useSettings((s) => s.categories)
  const rules = useSettings((s) => s.rules)
  const [edit, setEdit] = useState<{ category: Category | null } | null>(null)
  const [open, setOpen] = useState(false)
  const openEdit = (category: Category | null) => {
    setEdit({ category })
    setOpen(true)
  }
  const row = (c: Category) => {
    const count = rules.filter((r) => r.categoryId === c.id).length
    return (
      <ListRow
        key={c.id}
        icon={<CategoryIcon category={c} className="size-4" />}
        label={c.name}
        detail={`${count} règle${count > 1 ? 's' : ''}${c.builtin ? ' · fournie avec l’app' : ''}`}
        onClick={() => openEdit(c)}
      />
    )
  }
  const mine = categories.filter((c) => !isSystemCategory(c.id))
  return (
    <div className="space-y-6">
      <Section title="Dépenses">
        {mine.filter((c) => c.nature !== 'income').map(row)}
        <AddRow label="Nouvelle catégorie" onClick={() => openEdit(null)} />
      </Section>
      {mine.some((c) => c.nature === 'income') && (
        <Section title="Autres revenus">{mine.filter((c) => c.nature === 'income').map(row)}</Section>
      )}
      <Section
        title="Salaire, épargne, virements"
      >
        {categories
          .filter((c) => isSystemCategory(c.id))
          .map((c) => (
            <ListRow
              key={c.id}
              icon={<CategoryIcon category={c} className="size-4" />}
              label={c.name}
              detail="Automatique"
              onClick={() => openEdit(c)}
            />
          ))}
      </Section>
      <Panel open={open} onClose={() => setOpen(false)} title={edit?.category?.name ?? 'Nouvelle catégorie'}>
        {edit && <CategoryForm key={edit.category?.id ?? 'new'} category={edit.category} onDone={() => setOpen(false)} />}
      </Panel>
    </div>
  )
}

function CategoryForm({ category, onDone }: { category: Category | null; onDone: () => void }) {
  const settings = useSettings()
  const initial = categoryStyle(category ?? undefined)
  const [name, setName] = useState(category?.name ?? '')
  const [color, setColor] = useState<CategoryColor>(initial.color)
  const [icon, setIcon] = useState<IconName>(initial.icon)
  const [nature, setNature] = useState(category?.nature ?? 'expense')
  // Les catégories dont l'app a besoin (Courses, Divers) et les catégories système gardent leur nature.
  const fixedNature = !!category?.builtin
  const valid = name.trim() !== ''
  const save = () => {
    if (!valid) return
    const id = category?.id ?? settings.addCategory(name.trim())
    useSettings
      .getState()
      .updateCategory(id, { name: name.trim(), color, icon, ...(fixedNature ? {} : { nature }) })
    onDone()
  }
  const Preview = ICON_COMPONENTS[icon]
  return (
    <form
      className="space-y-5 p-4"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <Field label="Nom">
        <div className="flex items-center gap-2">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary" aria-hidden>
            <Preview className="size-4" style={{ color: categoryColor(color) }} />
          </span>
          <input
            aria-label="Nom de la catégorie"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={cn(inputClass, 'h-10 min-w-0 flex-1')}
          />
        </div>
      </Field>
      {!fixedNature && (
        <Field label="Nature">
          <div className="flex gap-2" role="group" aria-label="Nature">
            {(
              [
                ['expense', 'Dépense'],
                ['income', 'Revenu'],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                type="button"
                variant={nature === value ? 'secondary' : 'ghost'}
                aria-pressed={nature === value}
                onClick={() => setNature(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        </Field>
      )}
      <Field label="Couleur">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Couleur">
          {(Object.keys(CATEGORY_COLORS) as CategoryColor[]).map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Couleur ${c}`}
              aria-pressed={color === c}
              onClick={() => setColor(c)}
              className={cn(
                'size-9 rounded-full border-2 transition-transform active:scale-90',
                color === c ? 'border-foreground' : 'border-transparent',
              )}
              style={{ backgroundColor: categoryColor(c) }}
            />
          ))}
        </div>
      </Field>
      <Field label="Icône">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1" role="group" aria-label="Icône">
          {CATEGORY_ICONS.map((name) => {
            const Icon = ICON_COMPONENTS[name]
            return (
              <button
                key={name}
                type="button"
                aria-label={`Icône ${name}`}
                aria-pressed={icon === name}
                onClick={() => setIcon(name)}
                className={cn(
                  'grid size-11 place-items-center rounded-lg border transition-colors hover:bg-accent',
                  icon === name ? 'border-foreground/40 bg-secondary' : 'border-transparent',
                )}
              >
                <Icon className="size-4" style={{ color: categoryColor(color) }} aria-hidden />
              </button>
            )
          })}
        </div>
      </Field>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="submit" disabled={!valid}>
          {category ? 'Enregistrer' : 'Ajouter'}
        </Button>
        {category && !category.builtin && (
          <Button
            type="button"
            variant="ghost"
            className="ml-auto text-loss"
            onClick={() => {
              removeWithUndo(`« ${category.name} » supprimée`, () => settings.removeCategory(category.id))
              onDone()
            }}
          >
            <Trash2 /> Supprimer
          </Button>
        )}
      </div>
    </form>
  )
}
