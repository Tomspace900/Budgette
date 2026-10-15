import { ChevronDown, CircleAlert, FileUp } from 'lucide-react'
import { useMemo, useState } from 'react'
import { AccountIcon } from '@/components/AccountIcon'
import { inputClass } from '@/components/MoneyInput'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { type Account, ACCOUNT_TYPE_LABEL, type AccountType, BANK_NAME, knownAccounts } from '@/domain/accounts'
import { goalOf, goalsOf } from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { type ImportRecord, useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { Section } from './parts'

const TYPES = (Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map((type) => ({
  value: type,
  label: ACCOUNT_TYPE_LABEL[type],
}))

/** Relevés montrés sous un compte avant « Voir les autres ». */
const FOLDED = 2

/**
 * Comptes découverts par les imports, chacun avec son nom, son type (qui décide de l'épargne et
 * des placements), ses opérations et les relevés qui l'alimentent.
 */
export function AccountsSection({ onImport }: { onImport: () => void }) {
  const stored = useSettings((s) => s.accounts)
  const transactions = useLedger((s) => s.transactions)
  const imports = useLedger((s) => s.imports)
  const accounts = useMemo(() => knownAccounts(stored, transactions), [stored, transactions])
  const byAccount = useMemo(() => {
    const map = new Map<string, Transaction[]>()
    for (const t of transactions) map.set(t.account, [...(map.get(t.account) ?? []), t])
    return map
  }, [transactions])
  // Les relevés les plus récents d'abord ; un relevé de plusieurs comptes apparaît sous chacun.
  const recent = useMemo(() => [...imports].sort((a, b) => b.to.localeCompare(a.to) || b.importedAt.localeCompare(a.importedAt)), [imports])
  const orphans = recent.filter((r) => !r.accounts.some((id) => accounts.some((a) => a.id === id)))

  const importButton = (
    <Button variant="secondary" size="sm" onClick={onImport}>
      <FileUp /> Importer des relevés
    </Button>
  )
  if (accounts.length === 0) return <div>{importButton}</div>
  return (
    <Section title="Comptes" action={importButton}>
      {accounts.map((account) => (
        <AccountRow
          key={`${account.id}:${account.name}`}
          account={account}
          transactions={byAccount.get(account.id) ?? []}
          imports={recent.filter((r) => r.accounts.includes(account.id))}
        />
      ))}
      {orphans.length > 0 && (
        <div className="px-3 py-3">
          <p className="text-xs text-muted-foreground">Relevés sans compte connu</p>
          <ul className="mt-1.5 space-y-1.5">
            {orphans.map((record) => (
              <ImportLine key={record.id} record={record} />
            ))}
          </ul>
        </div>
      )}
    </Section>
  )
}

const monthYear = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric', timeZone: 'UTC' })

function AccountRow({ account, transactions, imports }: { account: Account; transactions: Transaction[]; imports: ImportRecord[] }) {
  const updateAccount = useSettings((s) => s.updateAccount)
  const settings = useSettings()
  // L'objectif ne se choisit que s'il y en a plusieurs du type du compte.
  const goals = account.type === 'current' ? [] : goalsOf(settings).filter((g) => g.type === account.type)
  const goal = goalOf(account.id, settings)
  const [name, setName] = useState(account.name)
  const [expanded, setExpanded] = useState(false)
  const commit = () => {
    const next = name.trim().replace(/\s+/g, ' ')
    if (next === '') setName(account.name)
    else if (next !== account.name) updateAccount(account, { name: next })
  }
  const dates = transactions.map((t) => t.date).sort()
  const shown = expanded ? imports : imports.slice(0, FOLDED)

  return (
    // Une colonne pour l'icône du compte, une pour le contenu : tout s'aligne sur le nom.
    <div className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 gap-y-2 px-3 py-3 text-sm">
      <AccountIcon account={account} className="size-4 self-center" />
      <div className="flex items-center gap-2">
        <input
          aria-label={`Nom du compte ${account.name}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          className={cn(inputClass, 'h-9 min-w-0 flex-1')}
        />
        <Picker
          label={`Type du compte ${account.name}`}
          value={account.type}
          onChange={(type) => updateAccount(account, { type: type as AccountType })}
          options={TYPES}
          className="h-9 w-40 shrink-0"
        />
      </div>

      <p className="col-start-2 text-xs text-muted-foreground">
        {BANK_NAME[account.bank]}
        {account.number && (
          <>
            {' · '}
            <span className="num">…{account.number.slice(-4)}</span>
          </>
        )}
        {dates.length > 0 && (
          <>
            {' · '}
            <span className="num">{dates.length}</span> opération{dates.length > 1 ? 's' : ''}, {monthYear(dates[0])} →{' '}
            {monthYear(dates.at(-1)!)}
          </>
        )}
      </p>

      {goals.length > 1 && goal && (
        <div className="col-start-2 flex items-center gap-2">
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
