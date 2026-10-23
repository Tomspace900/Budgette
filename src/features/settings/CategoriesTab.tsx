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
  budgetStart,
  envelopeAt,
  envelopeOf,
  envelopesIn,
  isRequiredCategory,
  natureOf,
  targetsFor,
} from '@/domain/settings'
import { todayIso } from '@/domain/pace'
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
  // L'enveloppe d'une catégorie est celle du budget en cours.
  const current = todayIso().slice(0, 7)
  const row = (c: Category) => {
    const count = rules.filter((r) => r.categoryId === c.id).length
    // Une dépense dit son enveloppe ; le reste passe par les règles.
    const nature = natureOf(c.id, settings)
    const envelope = nature === 'expense' ? envelopeAt(c.id, settings, current)?.name : undefined
    const place = envelope ? ` · ${envelope}` : ''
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

function CategoryForm({ category, nature: start, onDone }: { category: Category | null; nature: ChosenNature; onDone: () => void }) {
  const settings = useSettings()
  const initial = categoryStyle(category ?? undefined)
  const [name, setName] = useState(category?.name ?? '')
  const [color, setColor] = useState<CategoryColor>(initial.color)
  const [icon, setIcon] = useState<IconName>(initial.icon)
  const current = category ? natureOf(category.id, settings) : start
  const [nature, setNature] = useState<ChosenNature>(chosen(current))
  // Enveloppe dans le budget en cours ; une catégorie créée rejoint celle de « Divers » tant qu'on
  // n'en choisit pas une autre.
  const month = todayIso().slice(0, 7)
  const targets = targetsFor(settings, month)
  const shownEnvelope = envelopeOf(category?.id ?? '', settings, targets)
  const [envelope, setEnvelope] = useState(shownEnvelope)
  // Les catégories que le code désigne (Divers, Autres revenus, Virement interne) gardent leur nature.
  const fixedNature = !!category && isRequiredCategory(category.id)
  const valid = name.trim() !== ''
  const shownNature = fixedNature ? current : nature
  const isExpense = shownNature === 'expense'
  const save = () => {
    if (!valid) return
    const id = category?.id ?? settings.addCategory(name.trim())
    useSettings.getState().updateCategory(id, {
      name: name.trim(),
      color,
      icon,
      ...(fixedNature ? {} : { nature }),
      plannedId: undefined,
    })
    if (isExpense && envelope !== undefined && envelope !== shownEnvelope) {
      useSettings.getState().setTargets(budgetStart(settings, month), (t) => ({ ...t, parts: { ...t.parts, [id]: envelope } }))
    }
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
      {isExpense && envelope !== undefined && (
        <Field label="Enveloppe">
          <Picker
            label="Enveloppe de la catégorie"
            value={envelope}
            onChange={setEnvelope}
            className="h-10 w-full"
            options={envelopesIn(settings, targets).map((e) => ({ value: e.id, label: e.name, icon: <PosteIcon kind="envelope" /> }))}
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
