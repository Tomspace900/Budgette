import { CalendarClock, Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { CategoryPicker } from '@/components/CategoryPicker'
import { inputClass } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { normalize } from '@/domain/search'
import { FALLBACK, natureOf, NOT_PLANNED, type Rule } from '@/domain/settings'
import { cn } from '@/lib/utils'
import { removeWithUndo, useSettings } from '@/store/settings'
import { AddRow, Field, ListRow, Section } from './parts'

const plannedIcon = <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />

/** Condition d'une règle, telle qu'on la lit dans la liste. */
function conditionOf(rule: Rule): string {
  if (rule.merchant !== undefined) return `Marchand « ${rule.merchant} »`
  if (rule.mcc) return `Code marchand ${rule.mcc.join(', ')}`
  return `« ${rule.contains} »`
}

/** Les règles fournies avec l'application portent un identifiant en « r- ». */
const isBuiltinRule = (rule: Rule) => rule.id.startsWith('r-')

export function RulesTab() {
  const settings = useSettings()
  const [filter, setFilter] = useState('')
  const [edit, setEdit] = useState<{ rule: Rule | null } | null>(null)
  const [open, setOpen] = useState(false)
  const openEdit = (rule: Rule | null) => {
    setEdit({ rule })
    setOpen(true)
  }

  const targetOf = (rule: Rule) => {
    const category = settings.categories.find((c) => c.id === rule.categoryId)
    const planned = settings.planned.find((p) => p.id === rule.plannedId)
    return { name: [category?.name, planned?.name].filter(Boolean).join(' · '), category }
  }
  const words = normalize(filter).split(/\s+/).filter(Boolean)
  const visible = settings.rules.filter((rule) => {
    const text = normalize(`${rule.contains ?? ''} ${rule.merchant ?? ''} ${rule.mcc?.join(' ') ?? ''} ${targetOf(rule).name}`)
    return words.every((w) => text.includes(w))
  })
  const mine = visible.filter((r) => !isBuiltinRule(r))
  const builtin = visible.filter(isBuiltinRule)

  const row = (rule: Rule) => {
    const target = targetOf(rule)
    return (
      <ListRow
        key={rule.id}
        icon={<CategoryIcon category={target.category} className="size-4" />}
        label={conditionOf(rule)}
        detail={target.name}
        trailing={rule.amount !== undefined ? <Amount cents={rule.amount} tone="muted" className="text-xs" /> : undefined}
        onClick={() => openEdit(rule)}
      />
    )
  }

  return (
    <div className="space-y-6">
      <OwnerNames />

      <input
        type="search"
        aria-label="Filtrer les règles"
        placeholder={`Filtrer les ${settings.rules.length} règles par libellé ou catégorie…`}
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        className={cn(inputClass, 'h-10 w-full')}
      />

      <Section title={`Vos règles · ${mine.length}`}>
        {mine.map(row)}
        {mine.length === 0 && words.length > 0 && (
          <p className="px-3 py-3 text-sm text-muted-foreground">Aucune de vos règles ne correspond.</p>
        )}
        <AddRow label="Nouvelle règle" onClick={() => openEdit(null)} />
      </Section>

      <Section title={`Règles fournies · ${builtin.length}`}>
        {builtin.map(row)}
        {builtin.length === 0 && (
          <p className="px-3 py-3 text-sm text-muted-foreground">Aucune règle fournie ne correspond.</p>
        )}
      </Section>

      <Panel
        open={open}
        onClose={() => setOpen(false)}
        title={edit?.rule ? conditionOf(edit.rule) : 'Nouvelle règle'}
      >
        {edit && <RuleForm key={edit.rule?.id ?? 'new'} rule={edit.rule} onDone={() => setOpen(false)} />}
      </Panel>
    </div>
  )
}

/** Mes noms : un virement dont le libellé en porte un est à moi, et devient interne avec son miroir. */
function OwnerNames() {
  // Sélectionner `s.ownerNames ?? []` créerait un tableau neuf à chaque lecture : rendu sans fin.
  const names = useSettings((s) => s.ownerNames) ?? []
  const setOwnerNames = useSettings((s) => s.setOwnerNames)
  const [draft, setDraft] = useState('')
  const add = () => {
    const name = draft.trim().replace(/\s+/g, ' ')
    if (name === '') return
    if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) setOwnerNames([...names, name])
    setDraft('')
  }
  return (
    <Section title="Mes noms · virements internes">
      {names.map((name) => (
        <div key={name} className="flex min-h-12 items-center gap-3 px-3 text-sm">
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Retirer ${name}`}
            onClick={() =>
              removeWithUndo(`« ${name} » retiré`, () =>
                setOwnerNames((useSettings.getState().ownerNames ?? []).filter((n) => n !== name)),
              )
            }
          >
            <X />
          </Button>
        </div>
      ))}
      <form
        className="flex items-center gap-2 px-3 py-2"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input
          aria-label="Ajouter un nom"
          placeholder="Prénom Nom"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className={cn(inputClass, 'h-9 min-w-0 flex-1')}
        />
        <Button type="submit" variant="secondary" size="sm" disabled={draft.trim() === ''}>
          <Plus /> Ajouter
        </Button>
      </form>
    </Section>
  )
}

function RuleForm({ rule, onDone }: { rule: Rule | null; onDone: () => void }) {
  const settings = useSettings()
  const [contains, setContains] = useState(rule?.contains ?? '')
  const [categoryId, setCategoryId] = useState(
    rule?.categoryId ?? settings.categories.find((c) => natureOf(c.id, settings) === 'expense')?.id ?? FALLBACK,
  )
  const [plannedId, setPlannedId] = useState(rule?.plannedId ?? NOT_PLANNED)
  // Seule la cible d'une règle par code marchand, ou mémorisée pour un marchand, se modifie.
  const fixed = !!rule?.mcc || rule?.merchant !== undefined
  const valid = fixed || contains.trim() !== ''
  const save = () => {
    if (!valid) return
    const patch = {
      ...(fixed ? {} : { contains: contains.trim() }),
      categoryId,
      plannedId: plannedId === NOT_PLANNED ? undefined : plannedId,
    }
    if (rule) settings.updateRule(rule.id, patch)
    else settings.addRule(patch)
    onDone()
  }
  return (
    <form
      className="space-y-4 p-4"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      {rule?.merchant !== undefined ? (
        <Field label="Condition">
          <p className="text-sm">Le marchand s'appelle exactement « {rule.merchant} »</p>
        </Field>
      ) : fixed ? (
        <Field label="Condition">
          <p className="text-sm">
            Code marchand <span className="num">{rule!.mcc!.join(', ')}</span>
          </p>
        </Field>
      ) : (
        <Field label="Si le libellé contient">
          <input
            aria-label="Le libellé contient"
            value={contains}
            onChange={(e) => setContains(e.target.value)}
            placeholder="CARREFOUR, NAVIGO…"
            className={cn(inputClass, 'h-10 w-full')}
          />
        </Field>
      )}
      <Field label="Alors classer en">
        <CategoryPicker label="Catégorie" value={categoryId} onChange={setCategoryId} className="h-10 w-full" />
      </Field>
      <Field label="Et rattacher à">
        <Picker
          label="Dépense prévue"
          value={plannedId}
          onChange={setPlannedId}
          className="h-10 w-full"
          options={[
            { value: NOT_PLANNED, label: 'Aucune dépense prévue', icon: plannedIcon },
            ...settings.planned.map((p) => ({ value: p.id, label: p.name, icon: plannedIcon })),
          ]}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2 pt-2">
        <Button type="submit" disabled={!valid}>
          {rule ? 'Enregistrer' : 'Ajouter'}
        </Button>
        {rule && (
          <Button
            type="button"
            variant="ghost"
            className="ml-auto text-loss"
            onClick={() => {
              removeWithUndo('Règle supprimée', () => settings.removeRule(rule.id))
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
