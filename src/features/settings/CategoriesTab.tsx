import { Trash2 } from 'lucide-react'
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
  envelopeOf,
  envelopesOf,
  incomeOf,
  incomesOf,
  isRequiredCategory,
  natureOf,
} from '@/domain/settings'
import { cn } from '@/lib/utils'
import { removeWithUndo, useSettings } from '@/store/settings'
import { AddRow, Field, ListRow, PosteIcon, Section } from './parts'

export function CategoriesTab() {
  const settings = useSettings()
  const { categories, rules } = settings
  const [edit, setEdit] = useState<{ category: Category | null; nature: ChosenNature } | null>(null)
  const [open, setOpen] = useState(false)
  const openEdit = (category: Category | null, nature: ChosenNature) => {
    setEdit({ category, nature })
    setOpen(true)
  }
  const envelopeName = (id: string) => envelopesOf(settings).find((e) => e.id === id)?.name
  const incomeName = (id: string | undefined) => incomesOf(settings).find((i) => i.id === id)?.name
  const row = (c: Category) => {
    const count = rules.filter((r) => r.categoryId === c.id).length
    // Sa place dans le budget : l'enveloppe d'une dépense, le revenu prévu d'un revenu.
    const nature = natureOf(c.id, settings)
    const poste =
      nature === 'expense' ? envelopeName(envelopeOf(c.id, settings)) : nature === 'income' ? incomeName(incomeOf(c.id, settings)) : undefined
    const place = poste ? ` · ${poste}` : ''
    return (
      <ListRow
        key={c.id}
        icon={<CategoryIcon category={c} className="size-4" />}
        label={c.name}
        detail={`${count} règle${count > 1 ? 's' : ''}${place}`}
        onClick={() => openEdit(c, chosen(nature))}
      />
    )
  }
  return (
    <div className="space-y-6">
      {CATEGORY_GROUPS.map((group) => (
        <Section key={group.title} title={group.title}>
          {categories.filter((c) => group.natures.includes(natureOf(c.id, settings))).map(row)}
          <AddRow label="Nouvelle catégorie" onClick={() => openEdit(null, chosen(group.natures[0]))} />
        </Section>
      ))}
      <Panel open={open} onClose={() => setOpen(false)} title={edit?.category?.name ?? 'Nouvelle catégorie'}>
        {edit && (
          <CategoryForm
            key={edit.category?.id ?? `new-${edit.nature}`}
            category={edit.category}
            nature={edit.nature}
            onDone={() => setOpen(false)}
          />
        )}
      </Panel>
    </div>
  )
}

/** Natures qu'on choisit ; « Virement interne » n'appartient qu'à sa catégorie. */
type ChosenNature = Exclude<CategoryNature, 'internal'>
const NATURE_LABEL: Record<ChosenNature, string> = { expense: 'Dépense', income: 'Revenu', savings: 'Épargne' }
const chosen = (nature: CategoryNature): ChosenNature => (nature === 'internal' ? 'savings' : nature)
/** Revenu rattaché à aucun revenu prévu. */
const NO_INCOME = ''

function CategoryForm({ category, nature: start, onDone }: { category: Category | null; nature: ChosenNature; onDone: () => void }) {
  const settings = useSettings()
  const initial = categoryStyle(category ?? undefined)
  const [name, setName] = useState(category?.name ?? '')
  const [color, setColor] = useState<CategoryColor>(initial.color)
  const [icon, setIcon] = useState<IconName>(initial.icon)
  const current = category ? natureOf(category.id, settings) : start
  const [nature, setNature] = useState<ChosenNature>(chosen(current))
  // Une catégorie créée rejoint l'enveloppe de « Divers » tant qu'on n'en choisit pas une autre.
  const [envelope, setEnvelope] = useState(envelopeOf(category?.id ?? '', settings))
  const [income, setIncome] = useState((category && incomeOf(category.id, settings)) ?? NO_INCOME)
  // Les catégories que le code désigne (Divers, Autres revenus, Virement interne) gardent leur nature.
  const fixedNature = !!category && isRequiredCategory(category.id)
  const valid = name.trim() !== ''
  const shownNature = fixedNature ? current : nature
  const isExpense = shownNature === 'expense'
  const isIncome = shownNature === 'income'
  const save = () => {
    if (!valid) return
    const id = category?.id ?? settings.addCategory(name.trim())
    useSettings.getState().updateCategory(id, {
      name: name.trim(),
      color,
      icon,
      ...(fixedNature ? {} : { nature }),
      part: isExpense ? envelope : undefined,
      plannedId: isIncome && income !== NO_INCOME ? income : undefined,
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
        <Field label="Enveloppe">
          <Picker
            label="Enveloppe de la catégorie"
            value={envelope}
            onChange={setEnvelope}
            className="h-10 w-full"
            options={envelopesOf(settings).map((e) => ({ value: e.id, label: e.name, icon: <PosteIcon kind="envelope" /> }))}
          />
        </Field>
      )}
      {isIncome && (
        <Field label="Revenu prévu">
          <Picker
            label="Revenu prévu de la catégorie"
            value={income}
            onChange={setIncome}
            className="h-10 w-full"
            options={[
              { value: NO_INCOME, label: 'Aucun : autre revenu' },
              ...incomesOf(settings).map((i) => ({ value: i.id, label: i.name, icon: <PosteIcon kind="income" /> })),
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
