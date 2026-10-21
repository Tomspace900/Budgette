import { CircleAlert, FileUp, Link2, Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { AccountIcon } from '@/components/AccountIcon'
import { Panel } from '@/components/Panel'
import { inputClass } from '@/components/MoneyInput'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { type Account, ACCOUNT_TYPE_LABEL, type AccountType, BANK_NAME, hasConnector } from '@/domain/accounts'
import { accessState } from '@/domain/enableBanking'
import { goalOf, goalsOf } from '@/domain/settings'
import type { AccountId, Bank, Transaction } from '@/domain/types'
import { errorMessage } from '@/features/copilot/errors'
import { mutate } from '@/lib/convex'
import { cn } from '@/lib/utils'
import { type ImportRecord, useLedger } from '@/store/ledger'
import { removeWithUndo, useSettings } from '@/store/settings'
import { toast } from '@/store/toast'
import { api } from '../../../convex/_generated/api'
import { AttachLine, ConnectButton, RenewButton, SyncButton } from './AccountConnection'
import { type Connection, connectionOf, useBankReturn, useBankStatus } from './connection'
import { useAccounts } from './useAccounts'
import { AddRow, Field, Section } from './parts'

const TYPES = (Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map((type) => ({
  value: type,
  label: ACCOUNT_TYPE_LABEL[type],
}))
const BANKS = (Object.keys(BANK_NAME) as Bank[]).map((bank) => ({ value: bank, label: BANK_NAME[bank] }))

const TYPE_ORDER: Record<AccountType, number> = { current: 0, investment: 1, savings: 2 }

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
  useBankReturn()
  const [now] = useState(() => new Date().toISOString())
  const [declaring, setDeclaring] = useState(false)
  // Change à chaque ouverture : le volet de déclaration repart vide, sans se vider pendant qu'il se ferme.
  const [draft, setDraft] = useState(0)
  // Un seul volet pour la liste, comme ailleurs dans les réglages.
  const [openId, setOpenId] = useState<AccountId | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const opened = accounts.find((a) => a.id === openId)
  const byAccount = useMemo(() => {
    const map = new Map<string, Transaction[]>()
    for (const t of transactions) map.set(t.account, [...(map.get(t.account) ?? []), t])
    return map
  }, [transactions])
  // Les relevés les plus récents d'abord.
  const recent = useMemo(() => [...imports].sort((a, b) => b.to.localeCompare(a.to) || b.importedAt.localeCompare(a.importedAt)), [imports])
  const importsOf = (id: AccountId) => recent.filter((r) => r.accounts.includes(id))

  // Courants, placements, puis épargne ; dans chaque type, les comptes connectés d'abord.
  const sorted = accounts
    .map((account) => ({ account, connection: connectionOf(account, status, now) }))
    .sort((a, b) => TYPE_ORDER[a.account.type] - TYPE_ORDER[b.account.type] || Number(b.connection.kind === 'connected') - Number(a.connection.kind === 'connected'))

  return (
    <Section title="Comptes">
      {sorted.map(({ account, connection }) => (
        <AccountRow
          key={account.id}
          account={account}
          connection={connection}
          transactions={byAccount.get(account.id) ?? []}
          onImport={onImport}
          onOpen={() => {
            setOpenId(account.id)
            setPanelOpen(true)
          }}
        />
      ))}
      <AddRow
        label="Déclarer un compte"
        onClick={() => {
          setDraft((n) => n + 1)
          setDeclaring(true)
        }}
      />
      <Panel open={declaring} onClose={() => setDeclaring(false)} title="Nouveau compte">
        <DeclareAccount key={draft} connector={status?.configured ?? false} onDone={() => setDeclaring(false)} />
      </Panel>
      <Panel open={panelOpen && opened !== undefined} onClose={() => setPanelOpen(false)} title={opened?.name ?? ''}>
        {opened && (
          <AccountPanel
            key={opened.id}
            account={opened}
            connection={connectionOf(opened, status, now)}
            imports={importsOf(opened.id)}
            onImport={onImport}
            onRemoved={() => setPanelOpen(false)}
          />
        )}
      </Panel>
    </Section>
  )
}

/**
 * Volet de déclaration d'un compte. Sous le type, comment il s'alimentera : connexion à la banque
 * quand le connecteur la couvre, relevés CSV sinon.
 */
function DeclareAccount({ connector, onDone }: { connector: boolean; onDone: () => void }) {
  const addAccount = useSettings((s) => s.addAccount)
  const [bank, setBank] = useState<Bank>('boursobank')
  const [type, setType] = useState<AccountType>('current')
  const [name, setName] = useState('')
  const direct = connector && hasConnector({ bank, type })

  return (
    <form
      className="space-y-5 p-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (clean(name) === '') return
        addAccount({ bank, type, name: clean(name) })
        onDone()
      }}
    >
      <Field label="Banque">
        <Picker label="Banque" value={bank} onChange={(b) => setBank(b as Bank)} options={BANKS} className="h-10 w-full" />
      </Field>
      <Field label="Type">
        <Picker
          label="Type du compte"
          value={type}
          onChange={(t) => setType(t as AccountType)}
          options={TYPES.map((t) => ({ ...t, icon: <AccountIcon account={{ type: t.value, bank }} /> }))}
          className="h-10 w-full"
        />
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          {direct ? <Link2 className="size-3.5 shrink-0 text-gain" aria-hidden /> : <FileUp className="size-3.5 shrink-0" aria-hidden />}
          {direct ? 'Connexion directe à la banque' : 'Import de relevés CSV uniquement'}
        </p>
      </Field>
      <Field label="Nom">
        <input
          aria-label="Nom du compte"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={cn(inputClass, 'h-10 w-full')}
        />
      </Field>
      <Button type="submit" disabled={clean(name) === ''}>
        Déclarer
      </Button>
    </form>
  )
}

const longDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const moment = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/**
 * Un compte : nom, type, banque et numéro, la période qu'il couvre ; à droite, son lien avec la
 * banque (mis à jour quand, à connecter) ou, en repli, l'import d'un relevé. Un appui ouvre son
 * volet : modification et relevés CSV.
 */
function AccountRow({
  account,
  connection,
  transactions,
  onImport,
  onOpen,
}: {
  account: Account
  connection: Connection
  transactions: Transaction[]
  onImport: ImportStatement
  onOpen: () => void
}) {
  const picker = useRef<HTMLInputElement>(null)
  const dates = transactions.map((t) => t.date).sort()
  const connectable = connection.kind === 'available' || connection.kind === 'ready'
  const pickFile = () => picker.current?.click()

  return (
    <div className="text-sm">
      <div className="flex items-center gap-2 pr-3 transition-colors hover:bg-accent">
        <button
          type="button"
          onClick={onOpen}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 py-3 pl-3 text-left"
        >
          <AccountIcon account={account} className="mt-0.5 size-4" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{account.name}</span>
            <span className="block text-xs text-muted-foreground">
              {ACCOUNT_TYPE_LABEL[account.type]} · {BANK_NAME[account.bank]}
              {account.number && (
                <>
                  {' · n° '}
                  <span className="num">{account.number}</span>
                </>
              )}
            </span>
            <span className="block text-xs text-muted-foreground">
              {dates.length > 0 ? `${longDate(dates[0])} → ${longDate(dates.at(-1)!)}` : 'Aucune opération'}
            </span>
          </span>
        </button>
        {connection.kind === 'connected' && <ConnectionState account={account} connection={connection} />}
        {connectable && <ConnectButton account={account} connection={connection} />}
        {connection.kind === 'none' || connection.kind === 'mismatch' ? (
          <Button variant="outline" size="sm" onClick={pickFile}>
            <FileUp /> Importer<span className="hidden sm:inline"> un relevé</span>
          </Button>
        ) : null}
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
      {connection.kind === 'connected' && accessOf(connection) !== 'valid' && (
        <div className="px-3 pb-3 pl-10">
          <AccessLine connection={connection} />
        </div>
      )}
      {connection.kind === 'mismatch' && (
        <div className="px-3 pb-3 pl-10">
          <AttachLine account={account} numbers={connection.numbers} />
        </div>
      )}

    </div>
  )
}

type Connected = Extract<Connection, { kind: 'connected' }>

/** L'accès à la banque d'un compte connecté : valable, bientôt fini, ou fini. */
const accessOf = (connection: Connected) =>
  connection.expired || !connection.validUntil ? 'expired' : accessState(connection.validUntil, Date.now())

/**
 * À droite d'un compte connecté : dernière mise à jour, ou ce qui l'empêche, et la synchronisation.
 * La fin de l'accès et son renouvellement passent sous le compte (`AccessLine`), faute de place.
 */
function ConnectionState({ account, connection }: { account: Account; connection: Connected }) {
  if (connection.expired) return null
  const label = connection.error ? (
    <span className="text-destructive" title={connection.error}>
      Erreur
    </span>
  ) : (
    <>
      <Link2 className="size-3.5 shrink-0 text-gain" aria-hidden />
      <span className="text-muted-foreground">
        <span className="sr-only">Connecté, mis à jour le </span>
        {connection.syncedAt ? moment(connection.syncedAt) : 'Jamais'}
      </span>
    </>
  )
  return (
    <div className="flex shrink-0 items-center gap-1 text-xs">
      {label}
      <SyncButton account={account} reads={connection.reads} />
    </div>
  )
}

/** Fin de l'accès à la banque et son renouvellement : sous un compte quand elle approche, et dans son volet. */
function AccessLine({ connection }: { connection: Connected }) {
  const access = accessOf(connection)
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className={access === 'valid' ? 'text-muted-foreground' : 'text-warn'}>
        {access === 'expired' || !connection.validUntil ? 'Accès expiré' : `Accès jusqu'au ${longDate(connection.validUntil.slice(0, 10))}`}
      </span>
      {access !== 'valid' && connection.aspsp && <RenewButton aspsp={connection.aspsp} />}
    </div>
  )
}

/** Volet d'un compte : nom, type, objectif d'épargne, lien avec la banque et relevés CSV. */
function AccountPanel({
  account,
  connection,
  imports,
  onImport,
  onRemoved,
}: {
  account: Account
  connection: Connection
  imports: ImportRecord[]
  onImport: ImportStatement
  onRemoved: () => void
}) {
  const picker = useRef<HTMLInputElement>(null)
  const settings = useSettings()
  const { updateAccount, removeAccount } = settings
  // L'objectif ne se choisit que s'il y en a plusieurs du type du compte.
  const goals = account.type === 'current' ? [] : goalsOf(settings).filter((g) => g.type === account.type)
  const goal = goalOf(account.id, settings)
  const [name, setName] = useState(account.name)
  const [removing, setRemoving] = useState(false)
  const commitName = () => {
    const next = clean(name)
    if (next === '') setName(account.name)
    else if (next !== account.name) updateAccount(account.id, { name: next })
  }

  return (
    <div className="space-y-5 p-4">
      <Field label="Nom">
        <input
          aria-label="Nom du compte"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          className={cn(inputClass, 'h-10 w-full')}
        />
      </Field>
      <Field label="Type">
        <Picker
          label="Type du compte"
          value={account.type}
          onChange={(type) => updateAccount(account.id, { type: type as AccountType })}
          options={TYPES.map((t) => ({ ...t, icon: <AccountIcon account={{ type: t.value, bank: account.bank }} /> }))}
          className="h-10 w-full"
        />
      </Field>
      {goals.length > 1 && goal && (
        <Field label="Objectif">
          <Picker
            label="Objectif du compte"
            value={goal.id}
            onChange={(id) => updateAccount(account.id, { goal: id })}
            options={goals.map((g) => ({ value: g.id, label: g.name }))}
            className="h-10 w-full"
          />
        </Field>
      )}
      <Field label="Banque">
        <p>
          {BANK_NAME[account.bank]}
          {account.number && (
            <>
              {' · n° '}
              <span className="num">{account.number}</span>
            </>
          )}
        </p>
        {connection.kind === 'connected' && (
          <p className="text-xs text-muted-foreground">
            Connecté depuis le {account.syncFrom && longDate(account.syncFrom)}
            {connection.syncedAt && <> · mis à jour le {moment(connection.syncedAt)}</>}
          </p>
        )}
        {connection.kind === 'connected' && connection.error && <p className="text-xs text-destructive">{connection.error}</p>}
        {connection.kind === 'connected' && <AccessLine connection={connection} />}
      </Field>
      <Field label="Relevés CSV">
        {imports.length === 0 && <p className="text-xs text-muted-foreground">Aucun relevé</p>}
        {imports.length > 0 && (
          <ul className="space-y-2">
            {imports.map((record) => (
              <ImportLine key={record.id} record={record} />
            ))}
          </ul>
        )}
        {connection.kind !== 'connected' && (
          <>
            <Button variant="outline" size="sm" onClick={() => picker.current?.click()}>
              <FileUp /> Importer un relevé
            </Button>
            <input
              ref={picker}
              type="file"
              accept=".csv,text/csv,text/comma-separated-values,application/vnd.ms-excel"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) onImport(account.id, file)
              }}
            />
          </>
        )}
      </Field>
      <Button
        variant="destructive"
        size="sm"
        disabled={removing}
        onClick={() => {
          // Le serveur programme l'effacement avant que le compte ne quitte les réglages : il y lit sa banque.
          setRemoving(true)
          mutate(api.ledger.removeAccount, { account: account.id })
            .then(() => {
              onRemoved()
              removeWithUndo(`« ${account.name} » supprimé, avec ses opérations`, () => removeAccount(account.id))
            })
            .catch((e: unknown) => toast(errorMessage(e), { tone: 'error' }))
            .finally(() => setRemoving(false))
        }}
      >
        <Trash2 /> Supprimer le compte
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
