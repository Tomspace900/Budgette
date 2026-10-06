import { Landmark, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { CategoryPicker } from '@/components/CategoryPicker'
import { inputClass, MoneyInput } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { PostePicker } from '@/components/PostePicker'
import {
  envelopeOf,
  envelopesOf,
  FALLBACK,
  isValidRule,
  natureOf,
  NOT_PLANNED,
  plannedPoste,
  POSTE_NATURE,
  type Rule,
  ruleCondition,
} from '@/domain/settings'
import { cn } from '@/lib/utils'
import { removeWithUndo, useSettings } from '@/store/settings'
import { Field } from './parts'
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
  // Un poste d'une autre nature que la catégorie ne compte pas : la règle ne le garde pas.
  const poste = plannedPoste(plannedId, settings)
  const keptPoste = poste && POSTE_NATURE[poste.kind] === nature ? poste.id : NOT_PLANNED
  // Le marchand mémorisé et le code marchand ne se modifient pas ; le reste, si.
  const fixed = !!rule?.mcc || rule?.merchant !== undefined
  const draft: Omit<Rule, 'id'> = {
    ...(fixed ? { merchant: rule?.merchant, mcc: rule?.mcc } : { contains: contains.trim() || undefined }),
    amount: amountMode === 'any' ? undefined : amountMode === 'debit' ? -amount : amount,
    account: account === ANY_ACCOUNT ? undefined : account,
    categoryId,
    plannedId: keptPoste === NOT_PLANNED ? undefined : keptPoste,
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
      {nature !== 'internal' && (
        <Field label="Ligne du budget">
          <PostePicker
            label="Ligne du budget"
            nature={nature}
            envelopeName={envelope?.name}
            value={keptPoste}
            onChange={setPlannedId}
            settings={settings}
          />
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
