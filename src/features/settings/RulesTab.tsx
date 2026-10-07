import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { inputClass } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { accountOf } from '@/domain/accounts'
import { normalize } from '@/domain/search'
import { groupRules, plannedPoste, type Rule, ruleCondition, ruleKind } from '@/domain/settings'
import { cn } from '@/lib/utils'
import { useSettings } from '@/store/settings'
import { ListRow, Section } from './parts'
import { OwnerNames } from './OwnerNames'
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
  const plannedName = (rule: Rule) => plannedPoste(rule.plannedId, settings)?.name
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
