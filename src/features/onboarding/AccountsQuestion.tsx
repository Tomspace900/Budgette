import { useState } from 'react'
import { Picker } from '@/components/Picker'
import { ACCOUNT_TYPE_LABEL, type AccountType, BANK_DOT, BANK_NAME } from '@/domain/accounts'
import { ACCOUNT_PRESETS } from '@/domain/onboarding'
import type { Bank } from '@/domain/types'
import { cn } from '@/lib/utils'
import { useSettings } from '@/store/settings'
import { AddInline, ChoiceCard } from './parts'

const BANKS = (Object.keys(BANK_NAME) as Bank[]).map((bank) => ({ value: bank, label: BANK_NAME[bank] }))
const TYPES = (Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map((type) => ({ value: type, label: ACCOUNT_TYPE_LABEL[type] }))

const Dot = ({ bank }: { bank: Bank }) => <span aria-hidden className={cn('size-2 shrink-0 rounded-full', BANK_DOT[bank])} />

/** Les comptes de chaque banque, à cocher ; un compte coché est créé aussitôt, décoché retiré. */
export function AccountsQuestion() {
  const accounts = useSettings((s) => s.accounts) ?? []
  const { addAccount, removeAccount } = useSettings.getState()
  const [bank, setBank] = useState<Bank>('boursobank')
  const [type, setType] = useState<AccountType>('current')
  // Un compte proposé est coché quand un compte de sa banque et de son type existe.
  const proposed = (b: Bank, t: AccountType) => accounts.find((a) => a.bank === b && a.type === t)
  const others = accounts.filter(
    (a) => !ACCOUNT_PRESETS.some((p) => p.bank === a.bank && p.accounts.some((x) => x.type === a.type)) || a !== proposed(a.bank, a.type),
  )

  return (
    <div className="space-y-6">
      {ACCOUNT_PRESETS.map((preset) => (
        <section key={preset.bank} className="space-y-2">
          <h2 className="flex items-center gap-2 text-sm font-medium">
            <Dot bank={preset.bank} />
            {BANK_NAME[preset.bank]}
          </h2>
          {preset.accounts.map((a) => {
            const existing = proposed(preset.bank, a.type)
            return (
              <ChoiceCard
                key={a.type}
                checked={!!existing}
                label={existing?.name ?? a.name}
                detail={ACCOUNT_TYPE_LABEL[a.type]}
                onToggle={() => (existing ? removeAccount(existing.id) : addAccount({ bank: preset.bank, ...a }))}
              />
            )
          })}
        </section>
      ))}
      <section className="space-y-2">
        {others.length > 0 && <h2 className="text-sm font-medium">Autres comptes</h2>}
        {others.map((a) => (
          <ChoiceCard
            key={a.id}
            checked
            icon={<Dot bank={a.bank} />}
            label={a.name}
            detail={`${BANK_NAME[a.bank]} · ${ACCOUNT_TYPE_LABEL[a.type]}`}
            onToggle={() => removeAccount(a.id)}
          />
        ))}
        <AddInline label="Un autre compte" placeholder="Nom du compte" onAdd={(name) => addAccount({ bank, type, name })}>
          <Picker label="Banque" value={bank} onChange={(b) => setBank(b as Bank)} options={BANKS} className="h-10 w-40" />
          <Picker label="Type" value={type} onChange={(t) => setType(t as AccountType)} options={TYPES} className="h-10 w-36" />
        </AddInline>
      </section>
    </div>
  )
}
