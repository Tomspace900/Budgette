import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { inputClass } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { accountOf } from '@/domain/accounts'
import { normalize } from '@/domain/search'
import { groupRules, type Rule, ruleCondition, ruleKind } from '@/domain/settings'
import { cn } from '@/lib/utils'
import { removeWithUndo, useSettings } from '@/store/settings'
import { ListRow, Section } from './parts'
import { RulePanel } from './RulePanel'
import { useAccounts } from './useAccounts'

export function RulesTab() {
  const settings = useSettings()
  const accounts = useAccounts()
  const [filter, setFilter] = useState('')
  const [edit, setEdit] = useState<{ rule: Rule | null } | null>(null)
  const [open, setOpen] = useState(false)
  const openEdit = (rule: Rule | null) => {
    setEdit({ rule })
    setOpen(true)
  }

  const category = (id: string) => settings.categories.find((c) => c.id === id)
  const plannedName = (rule: Rule) => settings.planned.find((p) => p.id === rule.plannedId)?.name
  const accountName = (rule: Rule) =>
    rule.account !== undefined && (rule.contains?.trim() || rule.merchant !== undefined || rule.mcc)
      ? accountOf(rule.account, accounts).name
      : undefined
  const words = normalize(filter).split(/\s+/).filter(Boolean)
  const visible = settings.rules.filter((rule) => {
    const text = normalize(
      [ruleCondition(rule, accounts), ruleKind(rule), category(rule.categoryId)?.name, plannedName(rule), accountName(rule)]
        .filter(Boolean)
        .join(' '),
    )
    return words.every((w) => text.includes(w))
  })
  const groups = groupRules(visible, settings.categories)

  return (
    <div className="space-y-6">
      <OwnerNames />

      <div className="flex items-center gap-2">
        <input
          type="search"
          aria-label="Filtrer les règles"
          placeholder={`Filtrer les ${settings.rules.length} règles…`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className={cn(inputClass, 'h-10 min-w-0 flex-1')}
        />
        <Button variant="secondary" onClick={() => openEdit(null)}>
          <Plus /> Nouvelle règle
        </Button>
      </div>

      {groups.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {settings.rules.length === 0 ? 'Aucune règle.' : 'Aucune règle ne correspond.'}
        </p>
      )}
      {groups.map((group) => {
        const target = category(group.categoryId)
        return (
          <Section key={group.categoryId} title={`${target?.name ?? 'Catégorie supprimée'} · ${group.count}`}>
            {group.kinds.map(({ kind, rules }) => (
              <div key={kind} className="divide-y">
                <p className="px-3 pt-2.5 pb-1.5 text-xs text-muted-foreground">{kind}</p>
                {rules.map((rule) => (
                  <ListRow
                    key={rule.id}
                    icon={<CategoryIcon category={target} className="size-4" />}
                    label={ruleCondition(rule, accounts)}
                    detail={[accountName(rule), plannedName(rule)].filter(Boolean).join(' · ') || undefined}
                    trailing={rule.amount !== undefined ? <Amount cents={rule.amount} sign tone="muted" className="text-xs" /> : undefined}
                    onClick={() => openEdit(rule)}
                  />
                ))}
              </div>
            ))}
          </Section>
        )
      })}

      <RulePanel open={open} rule={edit?.rule ?? null} onClose={() => setOpen(false)} />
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
