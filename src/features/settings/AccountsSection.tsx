import { X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { inputClass } from '@/components/MoneyInput'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { type Account, ACCOUNT_TYPE_LABEL, type AccountType, BANK_DOT, BANK_NAME, knownAccounts } from '@/domain/accounts'
import { goalOf, goalsOf } from '@/domain/settings'
import type { Bank } from '@/domain/types'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { removeWithUndo, useSettings } from '@/store/settings'
import { AddRow, Field, Section } from './parts'

const TYPES = (Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map((type) => ({
  value: type,
  label: ACCOUNT_TYPE_LABEL[type],
}))
const BANKS = (Object.keys(BANK_NAME) as Bank[]).map((bank) => ({ value: bank, label: BANK_NAME[bank] }))

/**
 * Comptes suivis, découverts par les imports ou créés à la main : leur nom, et leur type, qui
 * décide de l'épargne et des placements.
 */
export function AccountsSection() {
  const stored = useSettings((s) => s.accounts)
  const transactions = useLedger((s) => s.transactions)
  const accounts = useMemo(() => knownAccounts(stored, transactions), [stored, transactions])
  const used = useMemo(() => new Set(transactions.map((t) => t.account)), [transactions])
  const [adding, setAdding] = useState(false)
  return (
    <>
      <Section title="Comptes">
        {accounts.map((account) => (
          <AccountRow key={`${account.id}:${account.name}`} account={account} removable={!used.has(account.id)} />
        ))}
        <AddRow label="Nouveau compte" onClick={() => setAdding(true)} />
      </Section>
      <Panel open={adding} onClose={() => setAdding(false)} title="Nouveau compte">
        {adding && <AccountForm onDone={() => setAdding(false)} />}
      </Panel>
    </>
  )
}

/** Compte créé à la main : sans numéro, l'import le retrouve par sa banque et son type. */
function AccountForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('')
  const [bank, setBank] = useState<Bank>('boursobank')
  const [type, setType] = useState<AccountType>('current')
  const valid = name.trim() !== ''
  return (
    <form
      className="space-y-4 p-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (!valid) return
        useSettings.getState().addAccount({ bank, type, name: name.trim().replace(/\s+/g, ' ') })
        onDone()
      }}
    >
      <Field label="Nom">
        <input
          aria-label="Nom du compte"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Compte courant"
          autoFocus
          className={cn(inputClass, 'h-10 w-full')}
        />
      </Field>
      <Field label="Banque">
        <Picker label="Banque" value={bank} onChange={(b) => setBank(b as Bank)} options={BANKS} className="h-10 w-full" />
      </Field>
      <Field label="Type">
        <Picker label="Type" value={type} onChange={(t) => setType(t as AccountType)} options={TYPES} className="h-10 w-full" />
      </Field>
      <Button type="submit" disabled={!valid}>
        Ajouter
      </Button>
    </form>
  )
}

function AccountRow({ account, removable }: { account: Account; removable: boolean }) {
  const updateAccount = useSettings((s) => s.updateAccount)
  const settings = useSettings()
  // L'objectif ne se choisit que s'il y en a plusieurs du type du compte.
  const goals = account.type === 'current' ? [] : goalsOf(settings).filter((g) => g.type === account.type)
  const goal = goalOf(account.id, settings)
  const [name, setName] = useState(account.name)
  const commit = () => {
    const next = name.trim().replace(/\s+/g, ' ')
    if (next === '') setName(account.name)
    else if (next !== account.name) updateAccount(account, { name: next })
  }
  return (
    <div className="space-y-2 px-3 py-2 text-sm">
      <div className="flex min-h-12 items-center gap-3">
        <span className={cn('size-1.5 shrink-0 rounded-full', BANK_DOT[account.bank])} aria-hidden />
        <div className="min-w-0 flex-1 space-y-0.5">
          <input
            aria-label={`Nom du compte ${account.name}`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
            className={cn(inputClass, 'h-9 w-full')}
          />
          <p className="truncate text-xs text-muted-foreground">
            {BANK_NAME[account.bank]}
            {account.number && <span className="num"> · …{account.number.slice(-4)}</span>}
          </p>
        </div>
        <Picker
          label={`Type du compte ${account.name}`}
          size="sm"
          value={account.type}
          onChange={(type) => updateAccount(account, { type: type as AccountType })}
          options={TYPES}
          className="w-36 shrink-0"
        />
        {removable && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Retirer ${account.name}`}
            onClick={() => removeWithUndo(`« ${account.name} » retiré`, () => useSettings.getState().removeAccount(account.id))}
          >
            <X />
          </Button>
        )}
      </div>
      {goals.length > 1 && goal && (
        <div className="flex items-center justify-between gap-3 pl-4.5">
          <span className="text-xs text-muted-foreground">Objectif</span>
          <Picker
            label={`Objectif du compte ${account.name}`}
            size="sm"
            value={goal.id}
            onChange={(id) => updateAccount(account, { goal: id })}
            options={goals.map((g) => ({ value: g.id, label: g.name }))}
          />
        </div>
      )}
    </div>
  )
}
