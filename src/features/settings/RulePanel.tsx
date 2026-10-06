import { Landmark, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { CategoryPicker } from '@/components/CategoryPicker'
import { inputClass, MoneyInput } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import {
  envelopeOf,
  envelopesOf,
  FALLBACK,
  goalOf,
  incomeOf,
  incomesOf,
  isValidRule,
  natureOf,
  NOT_PLANNED,
  type Rule,
  ruleCondition,
} from '@/domain/settings'
import { cn } from '@/lib/utils'
import { removeWithUndo, useSettings } from '@/store/settings'
import { Field, PosteIcon } from './parts'
import { useAccounts } from './useAccounts'

const accountIcon = <Landmark className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />

/**
 * Volet de création ou de modification d'une règle, le même partout : depuis Réglages → Règles,
 * ou depuis une opération (`initial` préremplit une règle nouvelle). `onSaved` reçoit la règle
 * enregistrée.
 */
export function RulePanel({
  open,
  rule,
  initial,
  onClose,
  onSaved,
}: {
  open: boolean
  rule: Rule | null
  initial?: Partial<Omit<Rule, 'id'>>
  onClose: () => void
  onSaved?: (rule: Omit<Rule, 'id'>) => void
}) {
  const accounts = useAccounts()
  return (
    <Panel open={open} onClose={onClose} title={rule ? ruleCondition(rule, accounts) : 'Nouvelle règle'}>
      {/* La clé remet le formulaire à zéro pour chaque règle ouverte. */}
      <RuleForm
        key={rule?.id ?? `new:${initial?.contains ?? ''}`}
        rule={rule}
        initial={initial}
        onDone={(saved) => {
          if (saved) onSaved?.(saved)
          onClose()
        }}
      />
    </Panel>
  )
}

type AmountMode = 'any' | 'debit' | 'credit'
const ANY_ACCOUNT = ''

function RuleForm({
  rule,
  initial,
  onDone,
}: {
  rule: Rule | null
  initial?: Partial<Omit<Rule, 'id'>>
  onDone: (saved?: Omit<Rule, 'id'>) => void
}) {
  const settings = useSettings()
  const accounts = useAccounts()
  const start = rule ?? initial
  const [contains, setContains] = useState(start?.contains ?? '')
  const [amountMode, setAmountMode] = useState<AmountMode>(
    start?.amount === undefined ? 'any' : start.amount < 0 ? 'debit' : 'credit',
  )
  const [amount, setAmount] = useState(Math.abs(start?.amount ?? 0))
  const [account, setAccount] = useState(start?.account ?? ANY_ACCOUNT)
  const [categoryId, setCategoryId] = useState(
    start?.categoryId ?? settings.categories.find((c) => natureOf(c.id, settings) === 'expense')?.id ?? FALLBACK,
  )
  const [plannedId, setPlannedId] = useState(start?.plannedId ?? NOT_PLANNED)
  const nature = natureOf(categoryId, settings)
  const envelope = envelopesOf(settings).find((e) => e.id === envelopeOf(categoryId, settings))
  const income = incomesOf(settings).find((i) => i.id === incomeOf(categoryId, settings))
  const goal = account === ANY_ACCOUNT ? undefined : goalOf(account, settings)
  // Le marchand mémorisé et le code marchand ne se modifient pas ; le reste, si.
  const fixed = !!rule?.mcc || rule?.merchant !== undefined
  const draft: Omit<Rule, 'id'> = {
    ...(fixed ? { merchant: rule?.merchant, mcc: rule?.mcc } : { contains: contains.trim() || undefined }),
    amount: amountMode === 'any' ? undefined : amountMode === 'debit' ? -amount : amount,
    account: account === ANY_ACCOUNT ? undefined : account,
    categoryId,
    // Seule une dépense se rattache à une dépense prévue ; un revenu suit le revenu prévu de sa catégorie.
    plannedId: plannedId === NOT_PLANNED || nature !== 'expense' ? undefined : plannedId,
  }
  const valid = isValidRule(draft) && (amountMode === 'any' || amount > 0)
  const save = () => {
    if (!valid) return
    if (rule) settings.updateRule(rule.id, draft)
    else settings.addRule(draft)
    onDone(draft)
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
      {/* Le poste du budget où vont les opérations : choisi pour une dépense, celui de la catégorie sinon. */}
      {nature === 'expense' && (
        <Field label="Poste du budget">
          <Picker
            label="Poste du budget"
            value={plannedId}
            onChange={setPlannedId}
            className="h-10 w-full"
            options={[
              { value: NOT_PLANNED, label: envelope?.name ?? 'Enveloppe', icon: <PosteIcon kind="envelope" />, group: 'Enveloppe de la catégorie' },
              ...settings.planned.map((p) => ({ value: p.id, label: p.name, icon: <PosteIcon kind="planned" />, group: 'Dépenses prévues' })),
            ]}
          />
        </Field>
      )}
      {nature === 'income' && (
        <Field label="Poste du budget">
          <p className="flex h-10 items-center gap-2 text-sm">
            <PosteIcon kind="income" />
            {income ? income.name : 'Autre revenu'}
          </p>
        </Field>
      )}
      {nature === 'savings' && goal && (
        <Field label="Poste du budget">
          <p className="flex h-10 items-center gap-2 text-sm">
            <PosteIcon kind={goal.type} />
            {goal.name}
          </p>
        </Field>
      )}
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
