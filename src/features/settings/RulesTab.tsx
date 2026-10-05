import { CalendarClock, Landmark, Plus, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryIcon } from '@/components/CategoryIcon'
import { CategoryPicker } from '@/components/CategoryPicker'
import { inputClass, MoneyInput } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { type Account, accountOf, knownAccounts } from '@/domain/accounts'
import { normalize } from '@/domain/search'
import { FALLBACK, groupRules, isValidRule, natureOf, NOT_PLANNED, type Rule, ruleKind } from '@/domain/settings'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { removeWithUndo, useSettings } from '@/store/settings'
import { Field, ListRow, Section } from './parts'

const plannedIcon = <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
const accountIcon = <Landmark className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />

/** Condition principale d'une règle, telle qu'on la lit dans la liste ; montant et compte à part. */
function conditionOf(rule: Rule, accounts: Account[]): string {
  if (rule.merchant !== undefined) return `Marchand « ${rule.merchant} »`
  if (rule.mcc) return `Code marchand ${rule.mcc.join(', ')}`
  if (rule.contains?.trim()) return `« ${rule.contains} »`
  return rule.account !== undefined ? accountOf(rule.account, accounts).name : 'Sans condition'
}

/** Comptes connus, réglages et opérations confondus. */
function useAccounts(): Account[] {
  const stored = useSettings((s) => s.accounts)
  const transactions = useLedger((s) => s.transactions)
  return useMemo(() => knownAccounts(stored, transactions), [stored, transactions])
}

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
      [conditionOf(rule, accounts), ruleKind(rule), category(rule.categoryId)?.name, plannedName(rule), accountName(rule)]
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
                    label={conditionOf(rule, accounts)}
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

      <Panel
        open={open}
        onClose={() => setOpen(false)}
        title={edit?.rule ? conditionOf(edit.rule, accounts) : 'Nouvelle règle'}
      >
        {edit && <RuleForm key={edit.rule?.id ?? 'new'} rule={edit.rule} accounts={accounts} onDone={() => setOpen(false)} />}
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

type AmountMode = 'any' | 'debit' | 'credit'
const ANY_ACCOUNT = ''

function RuleForm({ rule, accounts, onDone }: { rule: Rule | null; accounts: Account[]; onDone: () => void }) {
  const settings = useSettings()
  const [contains, setContains] = useState(rule?.contains ?? '')
  const [amountMode, setAmountMode] = useState<AmountMode>(
    rule?.amount === undefined ? 'any' : rule.amount < 0 ? 'debit' : 'credit',
  )
  const [amount, setAmount] = useState(Math.abs(rule?.amount ?? 0))
  const [account, setAccount] = useState(rule?.account ?? ANY_ACCOUNT)
  const [categoryId, setCategoryId] = useState(
    rule?.categoryId ?? settings.categories.find((c) => natureOf(c.id, settings) === 'expense')?.id ?? FALLBACK,
  )
  const [plannedId, setPlannedId] = useState(rule?.plannedId ?? NOT_PLANNED)
  // Le marchand mémorisé et le code marchand ne se modifient pas ; le reste, si.
  const fixed = !!rule?.mcc || rule?.merchant !== undefined
  const draft: Omit<Rule, 'id'> = {
    ...(fixed ? { merchant: rule?.merchant, mcc: rule?.mcc } : { contains: contains.trim() || undefined }),
    amount: amountMode === 'any' ? undefined : amountMode === 'debit' ? -amount : amount,
    account: account === ANY_ACCOUNT ? undefined : account,
    categoryId,
    plannedId: plannedId === NOT_PLANNED ? undefined : plannedId,
  }
  const valid = isValidRule(draft) && (amountMode === 'any' || amount > 0)
  const save = () => {
    if (!valid) return
    if (rule) settings.updateRule(rule.id, draft)
    else settings.addRule(draft)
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
            placeholder="CARREFOUR, SNCF…"
            className={cn(inputClass, 'h-10 w-full')}
          />
        </Field>
      )}
      <Field label="Montant">
        <div className="flex items-center gap-2">
          <Picker
            label="Montant"
            value={amountMode}
            onChange={(v) => setAmountMode(v as AmountMode)}
            className="h-10 min-w-0 flex-1"
            options={[
              { value: 'any', label: 'Tous les montants' },
              { value: 'debit', label: 'Débit de' },
              { value: 'credit', label: 'Crédit de' },
            ]}
          />
          {amountMode !== 'any' && <MoneyInput label="Montant exact" value={amount} onChange={setAmount} />}
        </div>
      </Field>
      <Field label="Compte">
        <Picker
          label="Compte"
          value={account}
          onChange={setAccount}
          className="h-10 w-full"
          options={[
            { value: ANY_ACCOUNT, label: 'Tous les comptes', icon: accountIcon },
            ...accounts.map((a) => ({ value: a.id, label: a.name, icon: accountIcon })),
          ]}
        />
      </Field>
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
