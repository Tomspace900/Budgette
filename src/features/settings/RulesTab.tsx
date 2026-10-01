import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { CategoryPicker } from '@/components/CategoryPicker'
import { inputClass } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Button } from '@/components/ui/button'
import { normalize } from '@/domain/search'
import { FALLBACK, type Line, type Rule } from '@/domain/settings'
import { cn } from '@/lib/utils'
import { removeWithUndo, useSettings } from '@/store/settings'
import { AddRow, Field, ListRow, Section } from './parts'

/** Une règle vise une dépense prévue ou une catégorie, jamais les deux. */
function ruleTarget(id: string, lines: Line[]): Pick<Rule, 'lineId' | 'categoryId'> {
  return lines.some((l) => l.id === id)
    ? { lineId: id, categoryId: undefined }
    : { categoryId: id, lineId: undefined }
}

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
    const line = settings.lines.find((l) => l.id === rule.lineId)
    const category = settings.categories.find((c) => c.id === (line?.categoryId ?? rule.categoryId ?? FALLBACK))
    return { name: line?.name ?? category?.name ?? '', category }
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
      <p className="text-xs text-muted-foreground">
        La première règle qui correspond l'emporte, les vôtres d'abord ; un classement manuel passe
        toujours devant.
      </p>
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

      <Section title={`Règles fournies · ${builtin.length}`} hint="Enseignes et codes marchands courants. Modifiables et supprimables.">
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

function RuleForm({ rule, onDone }: { rule: Rule | null; onDone: () => void }) {
  const settings = useSettings()
  const [contains, setContains] = useState(rule?.contains ?? '')
  const [target, setTarget] = useState(rule?.lineId ?? rule?.categoryId ?? settings.categories[0]?.id ?? FALLBACK)
  // Seule la cible d'une règle par code marchand, ou mémorisée pour un marchand, se modifie.
  const fixed = !!rule?.mcc || rule?.merchant !== undefined
  const valid = fixed || contains.trim() !== ''
  const save = () => {
    if (!valid) return
    const patch = { ...(fixed ? {} : { contains: contains.trim() }), ...ruleTarget(target, settings.lines) }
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
        <Field label="Condition" hint="Mémorisée quand vous avez validé un classement de Gemini : les opérations de ce marchand ne lui sont plus envoyées.">
          <p className="text-sm">Le marchand s'appelle exactement « {rule.merchant} »</p>
        </Field>
      ) : fixed ? (
        <Field label="Condition">
          <p className="text-sm">
            Code marchand <span className="num">{rule!.mcc!.join(', ')}</span>
          </p>
        </Field>
      ) : (
        <Field label="Si le libellé contient" hint="Sans tenir compte des majuscules ; le libellé bancaire brut compte aussi.">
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
        <CategoryPicker withLines label="Catégorie ou dépense prévue" value={target} onChange={setTarget} className="h-10 w-full" />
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
