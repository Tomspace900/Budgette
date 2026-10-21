import { ChevronDown, CircleAlert, FileUp, Link2, Pencil, Trash2 } from 'lucide-react'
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
import { AttachLine, ConnectButton, SyncButton } from './AccountConnection'
import { type Connection, connectionOf, useBankStatus } from './connection'
import { useAccounts } from './useAccounts'
import { AddRow, Section } from './parts'

const TYPES = (Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map((type) => ({
  value: type,
  label: ACCOUNT_TYPE_LABEL[type],
}))
const BANKS = (Object.keys(BANK_NAME) as Bank[]).map((bank) => ({ value: bank, label: BANK_NAME[bank] }))

const clean = (text: string) => text.trim().replace(/\s+/g, ' ')

/** Import d'un relevé CSV dans un compte choisi. */
export type ImportStatement = (accountId: AccountId, file: File) => void

/**
 * Comptes déclarés : banque, type (qui décide de l'épargne et des placements) et nom. Un compte que
 * le connecteur couvre se connecte à sa banque ; les autres s'alimentent de relevés CSV, importés
 * depuis le compte, dont le premier donne le numéro.
 */
export function AccountsSection({ onImport }: { onImport: ImportStatement }) {
  const accounts = useAccounts()
  const transactions = useLedger((s) => s.transactions)
  const imports = useLedger((s) => s.imports)
  const status = useBankStatus()
  const [now] = useState(() => new Date().toISOString())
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
          connection={connectionOf(account, status, now)}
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

const longDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const moment = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/**
 * Un compte : nom, type, banque et numéro ; la période qu'il couvre ; son lien avec la banque
 * (connecté et mis à jour quand, ou à connecter), et en repli ses relevés CSV, repliés.
 */
function AccountRow({
  account,
  connection,
  transactions,
  imports,
  onImport,
}: {
  account: Account
  connection: Connection
  transactions: Transaction[]
  imports: ImportRecord[]
  onImport: ImportStatement
}) {
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const dates = transactions.map((t) => t.date).sort()
  const connected = connection.kind === 'connected'
  const mismatches = imports.some((r) => (r.balanceCheck?.mismatches.length ?? 0) > 0)

  return (
    // Une colonne pour l'icône du compte, une pour le contenu : tout s'aligne sur le nom.
    <div className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 gap-y-2 px-3 py-3 text-sm">
      <AccountIcon account={account} className="mt-0.5 size-4" />
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{account.name}</p>
          <p className="text-xs text-muted-foreground">
            {ACCOUNT_TYPE_LABEL[account.type]} · {BANK_NAME[account.bank]}
            {account.number && (
              <>
                {' · n° '}
                <span className="num">{account.number}</span>
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {(connection.kind === 'available' || connection.kind === 'ready') && <ConnectButton account={account} connection={connection} />}
          {connected && !connection.expired && <SyncButton account={account} />}
          {!connected && connection.kind !== 'available' && connection.kind !== 'ready' && (
            <Button variant="outline" size="sm" onClick={() => picker.current?.click()}>
              <FileUp /> Importer<span className="hidden sm:inline"> un relevé</span>
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" aria-label={`Modifier ${account.name}`} aria-pressed={editing} onClick={() => setEditing(!editing)}>
            <Pencil />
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

      <div className="col-start-2 space-y-1 text-xs">
        <p className="text-muted-foreground">
          {dates.length > 0 ? (
            <>
              {longDate(dates[0])} → {longDate(dates.at(-1)!)}
            </>
          ) : (
            'Aucune opération'
          )}
        </p>
        {connected && <ConnectionState connection={connection} />}
        {connection.kind === 'mismatch' && <AttachLine account={account} numbers={connection.numbers} />}
      </div>

      {editing && <EditAccount account={account} removable={transactions.length === 0 && imports.length === 0} onDone={() => setEditing(false)} />}

      {imports.length > 0 && (
        <div className="col-start-2">
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            className="flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {mismatches && <CircleAlert className="size-3.5 text-warn" aria-label="Écart de solde" />}
            {imports.length} relevé{imports.length > 1 ? 's' : ''} CSV
            <ChevronDown className={cn('size-3.5 transition-transform', expanded && 'rotate-180')} aria-hidden />
          </button>
          {expanded && (
            <ul className="mt-1.5 space-y-1.5 border-l pl-3">
              {imports.map((record) => (
                <ImportLine key={record.id} record={record} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/** État d'un compte connecté : dernière mise à jour, ou ce qui l'empêche. */
function ConnectionState({ connection }: { connection: Extract<Connection, { kind: 'connected' }> }) {
  if (connection.expired) return <p className="text-warn">Accès à la banque expiré : relire la banque pour reprendre.</p>
  if (connection.error) return <p className="text-destructive">{connection.error}</p>
  return (
    <p className="flex items-center gap-1 text-muted-foreground">
      <Link2 className="size-3.5 text-gain" aria-hidden />
      {connection.syncedAt ? (
        <>
          Connecté · mis à jour le {moment(connection.syncedAt)}
        </>
      ) : (
        'Connecté · jamais synchronisé'
      )}
    </p>
  )
}

/** Nom, type, objectif d'épargne ; retrait d'un compte sans opération ni relevé. */
function EditAccount({ account, removable, onDone }: { account: Account; removable: boolean; onDone: () => void }) {
  const settings = useSettings()
  const { updateAccount, removeAccount } = settings
  // L'objectif ne se choisit que s'il y en a plusieurs du type du compte.
  const goals = account.type === 'current' ? [] : goalsOf(settings).filter((g) => g.type === account.type)
  const goal = goalOf(account.id, settings)
  const [name, setName] = useState(account.name)
  const commitName = () => {
    const next = clean(name)
    if (next === '') setName(account.name)
    else if (next !== account.name) updateAccount(account.id, { name: next })
  }

  return (
    <div className="col-start-2 flex flex-wrap items-center gap-2">
      <input
        aria-label={`Nom du compte ${account.name}`}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        className={cn(inputClass, 'h-9 min-w-0 flex-1 basis-40')}
      />
      <Picker
        label={`Type du compte ${account.name}`}
        value={account.type}
        onChange={(type) => updateAccount(account.id, { type: type as AccountType })}
        options={TYPES}
        className="h-9 w-40 shrink-0"
      />
      {goals.length > 1 && goal && (
        <Picker
          label={`Objectif du compte ${account.name}`}
          value={goal.id}
          onChange={(id) => updateAccount(account.id, { goal: id })}
          options={goals.map((g) => ({ value: g.id, label: g.name }))}
          className="h-9 w-40 shrink-0"
        />
      )}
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
      <Button variant="secondary" size="sm" onClick={onDone}>
        OK
      </Button>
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
