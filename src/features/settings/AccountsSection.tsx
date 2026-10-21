import { ChevronDown, CircleAlert, FileUp, Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { AccountIcon } from '@/components/AccountIcon'
import { inputClass } from '@/components/MoneyInput'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { type Account, ACCOUNT_TYPE_LABEL, type AccountType, BANK_NAME } from '@/domain/accounts'
import { goalOf, goalsOf } from '@/domain/settings'
import type { AccountId, Bank, Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { type ImportRecord, useLedger } from '@/store/ledger'
import { removeWithUndo, useSettings } from '@/store/settings'
import { BankSwitch } from './BankSwitch'
import { useAccounts } from './useAccounts'
import { AddRow, Section } from './parts'

const TYPES = (Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map((type) => ({
  value: type,
  label: ACCOUNT_TYPE_LABEL[type],
}))
const BANKS = (Object.keys(BANK_NAME) as Bank[]).map((bank) => ({ value: bank, label: BANK_NAME[bank] }))

/** Relevés montrés sous un compte avant « Voir les autres ». */
const FOLDED = 2

const clean = (text: string) => text.trim().replace(/\s+/g, ' ')

/** Import d'un relevé CSV dans un compte choisi. */
export type ImportStatement = (accountId: AccountId, file: File) => void

/**
 * Comptes déclarés : banque, type (qui décide de l'épargne et des placements) et nom. Un relevé
 * s'importe depuis son compte ; le numéro vient du premier relevé qui en donne un. Chacun montre
 * ses opérations et les relevés qui l'alimentent.
 */
export function AccountsSection({ onImport }: { onImport: ImportStatement }) {
  const accounts = useAccounts()
  const transactions = useLedger((s) => s.transactions)
  const imports = useLedger((s) => s.imports)
  const [declaring, setDeclaring] = useState(false)
  const byAccount = useMemo(() => {
    const map = new Map<string, Transaction[]>()
    for (const t of transactions) map.set(t.account, [...(map.get(t.account) ?? []), t])
    return map
  }, [transactions])
  // Les relevés les plus récents d'abord.
  const recent = useMemo(() => [...imports].sort((a, b) => b.to.localeCompare(a.to) || b.importedAt.localeCompare(a.importedAt)), [imports])

  return (
    <Section title="Comptes">
      {accounts.map((account) => (
        <AccountRow
          key={account.id}
          account={account}
          transactions={byAccount.get(account.id) ?? []}
          imports={recent.filter((r) => r.accounts.includes(account.id))}
          onImport={onImport}
        />
      ))}
      {declaring || accounts.length === 0 ? (
        <DeclareAccount onDone={accounts.length > 0 ? () => setDeclaring(false) : undefined} />
      ) : (
        <AddRow label="Déclarer un compte" onClick={() => setDeclaring(true)} />
      )}
    </Section>
  )
}

/** Formulaire de déclaration d'un compte. `onDone` : ferme le formulaire (absent pour le premier compte). */
function DeclareAccount({ onDone }: { onDone?: () => void }) {
  const addAccount = useSettings((s) => s.addAccount)
  const [bank, setBank] = useState<Bank>('boursobank')
  const [type, setType] = useState<AccountType>('current')
  const [name, setName] = useState('')

  return (
    <form
      className="flex flex-wrap items-center gap-2 px-3 py-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault()
        if (clean(name) === '') return
        addAccount({ bank, type, name: clean(name) })
        setName('')
        onDone?.()
      }}
    >
      <Picker label="Banque" value={bank} onChange={(b) => setBank(b as Bank)} options={BANKS} className="h-9 w-44 shrink-0" />
      <Picker
        label="Type du compte"
        value={type}
        onChange={(t) => setType(t as AccountType)}
        options={TYPES.map((t) => ({ ...t, icon: <AccountIcon account={{ type: t.value, bank }} /> }))}
        className="h-9 w-44 shrink-0"
      />
      <input
        aria-label="Nom du compte"
        placeholder="Nom"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className={cn(inputClass, 'h-9 min-w-0 flex-1 basis-40')}
      />
      <div className="flex gap-2">
        {onDone && (
          <Button type="button" variant="ghost" size="sm" onClick={onDone}>
            Annuler
          </Button>
        )}
        <Button type="submit" size="sm" disabled={clean(name) === ''}>
          Déclarer
        </Button>
      </div>
    </form>
  )
}

const dayOf = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'UTC' })

const monthYear = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric', timeZone: 'UTC' })

function AccountRow({
  account,
  transactions,
  imports,
  onImport,
}: {
  account: Account
  transactions: Transaction[]
  imports: ImportRecord[]
  onImport: ImportStatement
}) {
  const settings = useSettings()
  const { updateAccount, removeAccount } = settings
  // L'objectif ne se choisit que s'il y en a plusieurs du type du compte.
  const goals = account.type === 'current' ? [] : goalsOf(settings).filter((g) => g.type === account.type)
  const goal = goalOf(account.id, settings)
  const [name, setName] = useState(account.name)
  const [expanded, setExpanded] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const commitName = () => {
    const next = clean(name)
    if (next === '') setName(account.name)
    else if (next !== account.name) updateAccount(account.id, { name: next })
  }
  const dates = transactions.map((t) => t.date).sort()
  const shown = expanded ? imports : imports.slice(0, FOLDED)
  // Retirer un compte qui porte des opérations ou des relevés les laisserait sans compte.
  const removable = transactions.length === 0 && imports.length === 0

  return (
    // Une colonne pour l'icône du compte, une pour le contenu : tout s'aligne sur le nom.
    <div className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 gap-y-2 px-3 py-3 text-sm">
      <AccountIcon account={account} className="size-4 self-center" />
      <div className="flex items-center gap-2">
        <input
          aria-label={`Nom du compte ${account.name}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          className={cn(inputClass, 'h-9 min-w-0 flex-1')}
        />
        <Picker
          label={`Type du compte ${account.name}`}
          value={account.type}
          onChange={(type) => updateAccount(account.id, { type: type as AccountType })}
          options={TYPES}
          className="h-9 w-40 shrink-0"
        />
      </div>

      <div className="col-start-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {BANK_NAME[account.bank]}
          {account.number && (
            <>
              {' · n° '}
              <span className="num">{account.number}</span>
            </>
          )}
          {account.syncFrom ? (
            <>
              {' · relevés CSV, banque depuis le '}
              <span className="num">{dayOf(account.syncFrom)}</span>
            </>
          ) : (
            ' · relevés CSV'
          )}
          {dates.length > 0 && (
            <>
              {' · '}
              <span className="num">{dates.length}</span> opération{dates.length > 1 ? 's' : ''}, {monthYear(dates[0])} →{' '}
              {monthYear(dates.at(-1)!)}
            </>
          )}
        </p>
        <div className="flex gap-1">
          {removable && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Retirer le compte ${account.name}`}
              onClick={() => removeWithUndo(`« ${account.name} » retiré`, () => removeAccount(account.id))}
            >
              <Trash2 />
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => picker.current?.click()}>
            <FileUp /> Importer un relevé
          </Button>
        </div>
        <input
          ref={picker}
          type="file"
          // Android annonce parfois un CSV sous un autre type : sans eux, le fichier est grisé.
          accept=".csv,text/csv,text/comma-separated-values,application/vnd.ms-excel"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) onImport(account.id, file)
          }}
        />
      </div>

      <BankSwitch account={account} transactions={transactions} />

      {goals.length > 1 && goal && (
        <div className="col-start-2 flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Objectif</span>
          <Picker
            label={`Objectif du compte ${account.name}`}
            size="sm"
            value={goal.id}
            onChange={(id) => updateAccount(account.id, { goal: id })}
            options={goals.map((g) => ({ value: g.id, label: g.name }))}
          />
        </div>
      )}

      {imports.length > 0 && (
        <ul className="col-start-2 space-y-1.5 border-l pl-3">
          {shown.map((record) => (
            <ImportLine key={record.id} record={record} />
          ))}
          {imports.length > FOLDED && (
            <li>
              <button
                type="button"
                onClick={() => setExpanded(!expanded)}
                className="flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                {expanded ? 'Replier' : `Voir les ${imports.length - FOLDED} autres relevés`}
                <ChevronDown className={cn('size-3.5 transition-transform', expanded && 'rotate-180')} aria-hidden />
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

const shortDate = (date: string) => {
  const [, m, d] = date.split('-')
  return `${d}/${m}`
}

/** Un relevé importé : sa période, son fichier, ce qu'il a ajouté, et un écart de solde s'il y en a un. */
function ImportLine({ record }: { record: ImportRecord }) {
  const check = record.balanceCheck
  return (
    <li className="text-xs">
      <p className="flex items-baseline gap-2">
        <span className="num shrink-0">
          {shortDate(record.from)} → {shortDate(record.to)}
        </span>
        <span className="min-w-0 truncate text-muted-foreground">{record.fileName}</span>
      </p>
      <p className="text-muted-foreground">
        <span className="num">{record.added}</span> ajoutée{record.added > 1 ? 's' : ''}
        {record.duplicates > 0 && (
          <>
            {' · '}
            <span className="num">{record.duplicates}</span> déjà connue{record.duplicates > 1 ? 's' : ''}
          </>
        )}
      </p>
      {/* Le solde du relevé ne sert qu'à détecter une lecture fautive : on ne parle que des écarts. */}
      {check && check.mismatches.length > 0 && (
        <p className="flex items-center gap-1 text-warn">
          <CircleAlert className="size-3.5 shrink-0" aria-hidden /> Montants et solde du relevé ne concordent pas le{' '}
          {check.mismatches.map(shortDate).join(', ')}
        </p>
      )}
    </li>
  )
}
