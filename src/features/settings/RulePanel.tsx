import { Landmark, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { AccountIcon } from '@/components/AccountIcon'
import { Amount } from '@/components/Amount'
import { CategoryPicker } from '@/components/CategoryPicker'
import { inputClass, MoneyInput } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { PostePicker } from '@/components/PostePicker'
import { Button } from '@/components/ui/button'
import { useRulePreview } from '@/data/ledger'
import { shownLabel } from '@/domain/labels'
import { todayIso } from '@/domain/pace'
import {
  envelopeAt,
  FALLBACK,
  isValidRule,
  natureOf,
  NOT_PLANNED,
  plannedPoste,
  POSTE_NATURE,
  type Rule,
  ruleCondition,
} from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { removeWithUndo, useSettings } from '@/store/settings'
import { Field } from './parts'
import { RuleWordPicker } from './RuleWordPicker'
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
  transaction,
  onClose,
  onSaved,
}: {
  open: boolean
  rule: Rule | null
  initial?: Partial<Omit<Rule, 'id'>>
  transaction?: Transaction
  onClose: () => void
  onSaved?: (rule: Omit<Rule, 'id'>) => void
}) {
  const accounts = useAccounts()
  return (
    <Panel open={open} onClose={onClose} title={rule ? ruleCondition(rule, accounts) : 'Nouvelle règle'}>
      {/* La clé remet le formulaire à zéro pour chaque règle ouverte. */}
      <RuleForm
        key={rule?.id ?? `new:${transaction?.id ?? initial?.merchant ?? initial?.contains ?? ''}`}
        open={open}
        rule={rule}
        initial={initial}
        transaction={transaction}
        onDone={(saved) => {
          if (saved) onSaved?.(saved)
          onClose()
        }}
      />
    </Panel>
  )
}

type AmountMode = 'any' | 'debit' | 'credit'
type LabelMode = 'contains' | 'exact'
const ANY_ACCOUNT = ''

function RuleForm({
  open,
  rule,
  initial,
  transaction,
  onDone,
}: {
  open: boolean
  rule: Rule | null
  initial?: Partial<Omit<Rule, 'id'>>
  transaction?: Transaction
  onDone: (saved?: Omit<Rule, 'id'>) => void
}) {
  const settings = useSettings()
  const accounts = useAccounts()
  const start = rule ?? initial
  const [labelMode, setLabelMode] = useState<LabelMode>(start?.merchant !== undefined ? 'exact' : 'contains')
  const [label, setLabel] = useState(start?.merchant ?? start?.contains ?? '')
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
  // Une règle vaut pour tous les mois : l'enveloppe montrée est celle du budget en cours.
  const envelope = envelopeAt(categoryId, settings, todayIso().slice(0, 7))
  // Un poste d'une autre nature que la catégorie ne compte pas : la règle ne le garde pas.
  const poste = plannedPoste(plannedId, settings)
  const keptPoste = poste && POSTE_NATURE[poste.kind] === nature ? poste.id : NOT_PLANNED
  // Le code marchand ne se modifie pas ; le reste, si.
  const text = label.trim()
  const draft: Omit<Rule, 'id'> = {
    contains: labelMode === 'contains' && text ? text : undefined,
    merchant: labelMode === 'exact' && text ? text : undefined,
    mcc: rule?.mcc,
    amount: amountMode === 'any' ? undefined : amountMode === 'debit' ? -amount : amount,
    account: account === ANY_ACCOUNT ? undefined : account,
    categoryId,
    plannedId: keptPoste === NOT_PLANNED ? undefined : keptPoste,
  }
  const valid = isValidRule(draft) && (amountMode === 'any' || amount > 0)
  const preview = useRulePreview(draft, open && valid)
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
      {rule?.mcc && (
        <Field label="Code marchand">
          <p className="num text-sm">{rule.mcc.join(', ')}</p>
        </Field>
      )}
      <Field label="Libellé">
        <div className="flex items-center gap-2">
          <Picker
            label="Condition sur le libellé"
            value={labelMode}
            onChange={(v) => setLabelMode(v as LabelMode)}
            className="h-10 w-36 shrink-0"
            options={[
              { value: 'contains', label: 'Contient' },
              { value: 'exact', label: 'Est exactement' },
            ]}
          />
          <input
            aria-label={labelMode === 'exact' ? 'Le libellé est exactement' : 'Le libellé contient'}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="CARREFOUR, SNCF…"
            className={cn(inputClass, 'h-10 min-w-0 flex-1')}
          />
        </div>
        {transaction && labelMode === 'contains' && (
          <RuleWordPicker transaction={transaction} value={label} onChange={setLabel} />
        )}
      </Field>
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
            ...accounts.map((a) => ({ value: a.id, label: a.name, icon: <AccountIcon account={a} /> })),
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
      {valid && (
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="text-muted-foreground">Aperçu</span>
            <span className="num text-muted-foreground">
              {preview.loading
                ? '…'
                : preview.total === 0
                  ? 'Aucune opération concernée'
                  : preview.total === 1
                    ? '1 opération concernée'
                    : `${preview.total} opérations concernées`}
            </span>
          </div>
          {preview.sample.length > 0 && (
            <ul className="divide-y rounded-lg border bg-card">
              {preview.sample.map((t) => (
                <li key={t.id} className="flex items-center gap-2.5 px-3 py-2 text-xs">
                  <span className="num shrink-0 text-muted-foreground">
                    {t.date.slice(8, 10)}/{t.date.slice(5, 7)}/{t.date.slice(2, 4)}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{shownLabel(t)}</span>
                  <Amount
                    cents={t.amount}
                    sign
                    tone={t.flow === 'internal' ? 'muted' : 'auto'}
                    className="shrink-0 text-xs"
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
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
