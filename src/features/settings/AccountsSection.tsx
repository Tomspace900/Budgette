import { useMemo, useState } from 'react'
import { inputClass } from '@/components/MoneyInput'
import { Picker } from '@/components/Picker'
import { type Account, ACCOUNT_TYPE_LABEL, type AccountType, BANK_DOT, BANK_NAME, knownAccounts } from '@/domain/accounts'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { Section } from './parts'

const TYPES = (Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map((type) => ({
  value: type,
  label: ACCOUNT_TYPE_LABEL[type],
}))

/** Comptes découverts par les imports : leur nom, et leur type, qui décide de l'épargne et des placements. */
export function AccountsSection() {
  const stored = useSettings((s) => s.accounts)
  const transactions = useLedger((s) => s.transactions)
  const accounts = useMemo(() => knownAccounts(stored, transactions), [stored, transactions])
  if (accounts.length === 0) return null
  return (
    <Section title="Comptes">
      {accounts.map((account) => (
        <AccountRow key={`${account.id}:${account.name}`} account={account} />
      ))}
    </Section>
  )
}

function AccountRow({ account }: { account: Account }) {
  const updateAccount = useSettings((s) => s.updateAccount)
  const [name, setName] = useState(account.name)
  const commit = () => {
    const next = name.trim().replace(/\s+/g, ' ')
    if (next === '') setName(account.name)
    else if (next !== account.name) updateAccount(account, { name: next })
  }
  return (
    <div className="flex min-h-12 items-center gap-3 px-3 py-2 text-sm">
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
        className="shrink-0"
      />
    </div>
  )
}
