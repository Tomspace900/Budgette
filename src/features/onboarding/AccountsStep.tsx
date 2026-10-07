import { Picker } from '@/components/Picker'
import { ACCOUNT_TYPE_LABEL, type AccountType, BANK_NAME } from '@/domain/accounts'
import type { DraftAccount } from '@/domain/onboarding'
import type { Bank } from '@/domain/types'
import { AddRow, Section } from '@/features/settings/parts'
import { useOnboarding } from '@/store/onboarding'
import { uid } from './lists'
import { Row, TextInput } from './parts'

const BANKS = (Object.keys(BANK_NAME) as Bank[]).map((bank) => ({ value: bank, label: BANK_NAME[bank] }))
const TYPES = (Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map((type) => ({ value: type, label: ACCOUNT_TYPE_LABEL[type] }))

export function AccountsStep() {
  const accounts = useOnboarding((s) => s.draft.accounts)
  const update = useOnboarding((s) => s.update)
  const patch = (key: string, change: Partial<DraftAccount>) =>
    update((d) => ({ ...d, accounts: d.accounts.map((a) => (a.key === key ? { ...a, ...change } : a)) }))

  return (
    <Section title="Comptes">
      {accounts.map((account, i) => (
        <Row
          key={account.key}
          removeLabel={`Retirer ${account.name || 'ce compte'}`}
          onRemove={() => update((d) => ({ ...d, accounts: d.accounts.filter((a) => a.key !== account.key) }))}
        >
          <TextInput
            label="Nom du compte"
            placeholder="Compte courant"
            value={account.name}
            onChange={(name) => patch(account.key, { name })}
            autoFocus={i === accounts.length - 1 && account.name === ''}
            className="basis-full sm:basis-40"
          />
          <Picker
            label="Banque"
            value={account.bank}
            onChange={(bank) => patch(account.key, { bank: bank as Bank })}
            options={BANKS}
            className="flex-1 sm:w-40 sm:flex-none"
          />
          <Picker
            label="Type"
            value={account.type}
            onChange={(type) => patch(account.key, { type: type as AccountType, goal: undefined })}
            options={TYPES}
            className="flex-1 sm:w-36 sm:flex-none"
          />
        </Row>
      ))}
      <AddRow
        label="Nouveau compte"
        onClick={() =>
          update((d) => ({ ...d, accounts: [...d.accounts, { key: uid(), bank: 'boursobank', type: 'current', name: '' }] }))
        }
      />
    </Section>
  )
}
