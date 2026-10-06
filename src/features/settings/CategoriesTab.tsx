import { CalendarClock, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { CategoryIcon, ICON_COMPONENTS } from '@/components/CategoryIcon'
import { inputClass } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import {
  CATEGORY_COLORS,
  CATEGORY_ICONS,
  type CategoryColor,
  type CategoryIcon as IconName,
  categoryColor,
  categoryStyle,
} from '@/domain/categoryStyle'
import {
  CATEGORY_GROUPS,
  type Category,
  type CategoryNature,
  type DailyPart,
  EXPECTED_INCOME,
  isRequiredCategory,
  NOT_PLANNED,
  natureOf,
  partOf,
} from '@/domain/settings'
import { cn } from '@/lib/utils'
import { removeWithUndo, useSettings } from '@/store/settings'
import { AddRow, Field, ListRow, Section } from './parts'

export function CategoriesTab() {
  const categories = useSettings((s) => s.categories)
  const rules = useSettings((s) => s.rules)
  const planned = useSettings((s) => s.planned)
  const [edit, setEdit] = useState<{ category: Category | null } | null>(null)
  const [open, setOpen] = useState(false)
  const openEdit = (category: Category | null) => {
    setEdit({ category })
    setOpen(true)
  }
  const row = (c: Category) => {
    const count = rules.filter((r) => r.categoryId === c.id).length
    // Une dépense dit sa place dans le budget : sa part du quotidien, ou sa dépense prévue ; un
    // revenu, s'il alimente le revenu prévu.
    const linked = planned.find((p) => p.id === c.plannedId)
    const nature = natureOf(c.id, { categories })
    const place =
      nature === 'expense'
        ? ` · ${linked ? linked.name : PART_LABEL[partOf(c.id, { categories })]}`
        : nature === 'income' && c.plannedId === EXPECTED_INCOME
          ? ` · ${EXPECTED_INCOME_LABEL}`
          : ''
    return (
      <ListRow
        key={c.id}
        icon={<CategoryIcon category={c} className="size-4" />}
        label={c.name}
        detail={`${count} règle${count > 1 ? 's' : ''}${place}`}
        onClick={() => openEdit(c)}
      />
    )
  }
  return (
    <div className="space-y-6">
      {CATEGORY_GROUPS.map((group, i) => (
        <Section key={group.title} title={group.title}>
          {categories.filter((c) => group.natures.includes(natureOf(c.id, { categories }))).map(row)}
          {i === 0 && <AddRow label="Nouvelle catégorie" onClick={() => openEdit(null)} />}
        </Section>
      ))}
      <Panel open={open} onClose={() => setOpen(false)} title={edit?.category?.name ?? 'Nouvelle catégorie'}>
        {edit && <CategoryForm key={edit.category?.id ?? 'new'} category={edit.category} onDone={() => setOpen(false)} />}
      </Panel>
    </div>
  )
}

const PART_LABEL: Record<DailyPart, string> = { essential: 'Essentiel', pleasure: 'Plaisir' }
const EXPECTED_INCOME_LABEL = 'Revenu prévu'

/** Natures qu'on choisit ; « Virement interne » n'appartient qu'à sa catégorie. */
type ChosenNature = Exclude<CategoryNature, 'internal'>
const NATURE_LABEL: Record<ChosenNature, string> = { expense: 'Dépense', income: 'Revenu', savings: 'Épargne' }

function CategoryForm({ category, onDone }: { category: Category | null; onDone: () => void }) {
  const settings = useSettings()
  const initial = categoryStyle(category ?? undefined)
  const [name, setName] = useState(category?.name ?? '')
  const [color, setColor] = useState<CategoryColor>(initial.color)
  const [icon, setIcon] = useState<IconName>(initial.icon)
  const current = category ? natureOf(category.id, settings) : 'expense'
  const [nature, setNature] = useState<ChosenNature>(current === 'internal' ? 'expense' : current)
  const [part, setPart] = useState<DailyPart>(category ? partOf(category.id, settings) : 'pleasure')
  const [plannedId, setPlannedId] = useState(
    settings.planned.some((p) => p.id === category?.plannedId) ? category!.plannedId! : NOT_PLANNED,
  )
  const [expected, setExpected] = useState(category?.plannedId === EXPECTED_INCOME)
  // Les catégories que le code désigne (Divers, Autres revenus, Virement interne) gardent leur nature.
  const fixedNature = !!category && isRequiredCategory(category.id)
  const valid = name.trim() !== ''
  const shownNature = fixedNature ? current : nature
  const isExpense = shownNature === 'expense'
  const isIncome = shownNature === 'income'
  const save = () => {
    if (!valid) return
    const id = category?.id ?? settings.addCategory(name.trim())
    const linked = isExpense ? (plannedId === NOT_PLANNED ? undefined : plannedId) : isIncome && expected ? EXPECTED_INCOME : undefined
    useSettings.getState().updateCategory(id, {
      name: name.trim(),
      color,
      icon,
      ...(fixedNature ? {} : { nature }),
      ...(isExpense ? { part } : {}),
      plannedId: linked,
    })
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
            {(Object.entries(NATURE_LABEL) as [ChosenNature, string][]).map(([value, label]) => (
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
      {isExpense && (
        <Field label="Budget quotidien">
          <div className="flex gap-2" role="group" aria-label="Part du budget quotidien">
            {(Object.keys(PART_LABEL) as DailyPart[]).map((value) => (
              <Button
                key={value}
                type="button"
                variant={part === value ? 'secondary' : 'ghost'}
                aria-pressed={part === value}
                onClick={() => setPart(value)}
              >
                {PART_LABEL[value]}
              </Button>
            ))}
          </div>
        </Field>
      )}
      {isIncome && (
        <Field label={EXPECTED_INCOME_LABEL}>
          <div className="flex gap-2" role="group" aria-label={EXPECTED_INCOME_LABEL}>
            {(
              [
                [true, 'Salaire'],
                [false, 'Autre revenu'],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={label}
                type="button"
                variant={expected === value ? 'secondary' : 'ghost'}
                aria-pressed={expected === value}
                onClick={() => setExpected(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        </Field>
      )}
      {isExpense && settings.planned.length > 0 && (
        <Field label="Dépense prévue">
          <Picker
            label="Dépense prévue de la catégorie"
            value={plannedId}
            onChange={setPlannedId}
            className="h-10 w-full"
            options={[
              { value: NOT_PLANNED, label: 'Aucune : budget quotidien' },
              ...settings.planned.map((p) => ({
                value: p.id,
                label: p.name,
                icon: <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
              })),
            ]}
          />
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
        {category && !isRequiredCategory(category.id) && (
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
