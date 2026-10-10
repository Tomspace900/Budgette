import { useAction, useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { Plus, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import {
  type Account,
  type AccountChoice,
  accountOf,
  BANK_DOT,
  BANK_NAME,
  defaultChoices,
  knownAccounts,
  proposeAccounts,
} from '@/domain/accounts'
import type { Bank } from '@/domain/types'
import { errorMessage } from '@/features/copilot/errors'
import { ImportRow } from '@/features/import/ImportView'
import { takeBankReturn } from '@/lib/bankReturn'
import { convex, isDemo } from '@/lib/convex'
import { cn } from '@/lib/utils'
import { askAccounts } from '@/store/accountPrompt'
import { confirm } from '@/store/confirm'
import { type ImportRecord, useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { toast } from '@/store/toast'
import { api } from '../../../convex/_generated/api'
import { AccountRow } from './AccountRow'

type Status = FunctionReturnType<typeof api.banks.status>
type Link = Status['links'][number]
type Available = FunctionReturnType<typeof api.banks.available>[number]

/** Un accès qui finit dans moins de ce nombre de jours se propose au renouvellement. */
const RENEW_DAYS = 14
const BANKS = Object.keys(BANK_NAME) as Bank[]

const day = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })
const moment = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const added = (n: number) => `${n} opération${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''}`

/**
 * Rattache aux comptes Budgette les comptes de la banque qui ne le sont pas encore, comme pour un
 * relevé : reconnus par leur numéro, sinon confirmés. `false` : la question a été fermée.
 */
async function attachAccounts(link: Link): Promise<boolean> {
  const pending = link.accounts.filter((a) => a.account === undefined && !a.ignored)
  if (pending.length === 0) return true
  const accounts = useSettings.getState().accounts ?? []
  const transactions = useLedger.getState().transactions
  const read: Account[] = pending.map((a) => ({ ...a.proposal, bank: link.bank }))
  const proposals = proposeAccounts(read, accounts, transactions)
  let choices: AccountChoice[] = defaultChoices(proposals.filter((p) => p.sure))
  const unsure = proposals.filter((p) => !p.sure)
  if (unsure.length > 0) {
    const answer = await askAccounts({ fileName: link.aspsp.name, proposals: unsure, known: knownAccounts(accounts, transactions) })
    if (answer === null) return false
    choices = [...choices, ...answer]
  }
  const created = choices.flatMap((c) => ('create' in c ? [c.create] : []))
  if (created.length > 0) useSettings.getState().addAccounts(created)
  const target = new Map(choices.map((c) => [c.id, 'target' in c ? c.target : c.create.id]))
  await convex.mutation(api.banks.mapAccounts, {
    linkId: link.id,
    accounts: pending.flatMap((a) => {
      const account = target.get(a.proposal.id)
      return account ? [{ uid: a.uid, account }] : []
    }),
  })
  return true
}

async function synchronize(): Promise<void> {
  const { added: count, errors } = await convex.action(api.banks.sync, {})
  for (const error of errors) toast(error, { tone: 'error' })
  if (errors.length === 0) toast(count > 0 ? added(count) : 'Aucune nouvelle opération')
}

/** Part vers la banque choisie, qui renverra ici une fois l'accès donné. */
async function connect(bank: { name: string; country: string; maxValidity?: number }): Promise<void> {
  const url = await convex.action(api.banks.start, { name: bank.name, country: bank.country, maxValidity: bank.maxValidity })
  window.location.assign(url)
}

/**
 * Retour de la banque après l'autorisation (lu au chargement, `lib/bankReturn.ts`) : la session
 * est ouverte, les comptes rattachés, puis une première lecture lancée.
 */
function useBankReturn() {
  useEffect(() => {
    const back = takeBankReturn()
    if (!back) return
    const { code, state, error } = back
    if (!code) {
      toast(`La banque n'a pas donné accès${error ? ` : ${error}` : ''}.`, { tone: 'error' })
      return
    }
    void (async () => {
      try {
        const link = await convex.action(api.banks.complete, { code, state })
        if (await attachAccounts(link)) await synchronize()
      } catch (e) {
        toast(errorMessage(e), { tone: 'error' })
      }
    })()
  }, [])
}

/** Lance une tâche d'un bouton : occupé pendant, erreur en toast. */
function useTask(): [boolean, (task: () => Promise<unknown>) => Promise<void>] {
  const [busy, setBusy] = useState(false)
  const run = async (task: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await task()
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  return [busy, run]
}

/**
 * Banques suivies, chacune avec ses comptes et d'où viennent leurs opérations : la banque reliée
 * (synchronisation) ou ses relevés CSV. `onImport` : le choix de fichiers de l'app ; absent (au
 * démarrage), la section a le sien.
 */
export function BanksSection({ onImport }: { onImport?: () => void }) {
  useBankReturn()
  const status = useQuery(api.banks.status, isDemo ? 'skip' : {})
  const stored = useSettings((s) => s.accounts)
  const transactions = useLedger((s) => s.transactions)
  const imports = useLedger((s) => s.imports)
  const accounts = useMemo(() => knownAccounts(stored, transactions), [stored, transactions])
  const links = useMemo(() => status?.links ?? [], [status])
  const [syncing, sync] = useTask()
  const picker = useRef<HTMLInputElement>(null)
  const importNow = onImport ?? (() => picker.current?.click())

  const shown = BANKS.filter((b) => accounts.some((a) => a.bank === b) || links.some((l) => l.bank === b))
  const missing = BANKS.filter((b) => !shown.includes(b))
  const linkable = status?.configured === true

  return (
    <section className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <h2 className="text-sm font-medium">Banques</h2>
        {links.some((l) => !l.expired) && (
          <Button variant="ghost" size="sm" disabled={syncing} onClick={() => void sync(synchronize)}>
            <RefreshCw className={cn(syncing && 'animate-spin')} /> {syncing ? 'Synchronisation…' : 'Synchroniser'}
          </Button>
        )}
      </div>
      {shown.map((bank) => (
        <BankCard
          key={bank}
          bank={bank}
          accounts={accounts.filter((a) => a.bank === bank)}
          links={links.filter((l) => l.bank === bank)}
          imports={imports.filter((r) => r.bank === bank)}
          linkable={linkable}
          onImport={importNow}
        />
      ))}
      {missing.length > 0 && <AddBank banks={missing} linkable={linkable} onImport={importNow} />}
      {status && !status.configured && (
        <div className="space-y-2 rounded-xl border bg-card px-3 py-3 text-xs">
          <p className="text-warn">Liaison bancaire à configurer</p>
          <pre className="num overflow-x-auto rounded-lg border bg-background px-3 py-2">
            {`pnpm exec convex env set ENABLE_BANKING_APP_ID <id> --prod
pnpm exec convex env set ENABLE_BANKING_PRIVATE_KEY --prod < <id>.pem`}
          </pre>
          <p className="text-muted-foreground">
            Adresse de retour : <span className="num break-all text-foreground">{status.redirectUrl}</span>
          </p>
        </div>
      )}
      {!onImport && <ImportPicker input={picker} />}
    </section>
  )
}

/** Choix de fichiers propre à la section, quand l'app ne fournit pas le sien (démarrage). */
function ImportPicker({ input }: { input: React.RefObject<HTMLInputElement | null> }) {
  return (
    <input
      ref={input}
      type="file"
      accept=".csv,text/csv,text/comma-separated-values,application/vnd.ms-excel"
      multiple
      hidden
      onChange={async (e) => {
        const files = [...(e.target.files ?? [])]
        e.target.value = ''
        if (files.length === 0) return
        const { records, failures } = await useLedger.getState().importFiles(files)
        for (const f of failures) toast(`${f.fileName} : ${f.error}`, { tone: 'error' })
        const count = records.reduce((n, r) => n + r.added, 0)
        if (records.length > 0) toast(added(count))
      }}
    />
  )
}

/** D'où viennent les opérations d'un compte : la banque reliée, sinon ses relevés. */
function sourceOf(account: Account, links: Link[], imports: ImportRecord[], lastDay: string | undefined): string {
  const synced = links.flatMap((l) => l.accounts.filter((a) => a.account === account.id && a.from).map((a) => a.from!))
  if (synced.length > 0) return `synchronisé depuis le ${day(synced.sort()[0])}`
  const lastImport = imports
    .filter((r) => r.accounts.includes(account.id))
    .map((r) => r.to)
    .sort()
    .at(-1)
  if (lastImport) return `relevés jusqu'au ${day(lastImport)}`
  return lastDay ? `opérations jusqu'au ${day(lastDay)}` : 'aucune opération'
}

function BankCard({
  bank,
  accounts,
  links,
  imports,
  linkable,
  onImport,
}: {
  bank: Bank
  accounts: Account[]
  links: Link[]
  imports: ImportRecord[]
  linkable: boolean
  onImport: () => void
}) {
  const transactions = useLedger((s) => s.transactions)
  const remove = useMutation(api.banks.remove)
  const [busy, run] = useTask()
  const [now] = useState(() => Date.now())
  const [choosing, setChoosing] = useState(false)
  const used = useMemo(() => new Set(transactions.map((t) => t.account)), [transactions])
  const lastDay = useMemo(() => {
    const last = new Map<string, string>()
    for (const t of transactions) if (t.bookedOn > (last.get(t.account) ?? '')) last.set(t.account, t.bookedOn)
    return last
  }, [transactions])

  const link = links[0]
  const ending = link && !link.expired && Date.parse(link.validUntil) - now < RENEW_DAYS * 86_400_000
  const unmapped = links.flatMap((l) => l.accounts.filter((a) => a.account === undefined && !a.ignored))

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="space-y-0.5 px-3 pt-3 pb-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <span className={cn('size-2 shrink-0 rounded-full', BANK_DOT[bank])} aria-hidden />
            <span className="truncate">{BANK_NAME[bank]}</span>
          </p>
          {link && (
            <p className={cn('num shrink-0 text-xs', link.expired ? 'text-loss' : ending ? 'text-warn' : 'text-muted-foreground')}>
              {link.expired ? 'accès expiré' : `reliée jusqu'au ${day(link.validUntil)}`}
            </p>
          )}
        </div>
        {link?.lastSyncAt && (
          <p className="text-xs text-muted-foreground">
            lue le <span className="num">{moment(link.lastSyncAt)}</span>
            {link.lastAdded !== undefined && link.lastAdded > 0 && <> · {added(link.lastAdded)}</>}
          </p>
        )}
        {link?.lastError && !link.expired && <p className="text-xs text-loss">{link.lastError}</p>}
      </div>

      <div className="divide-y">
        {accounts.map((account) => (
          <AccountRow
            key={`${account.id}:${account.name}`}
            account={account}
            removable={!used.has(account.id) && !links.some((l) => l.accounts.some((a) => a.account === account.id))}
            detail={sourceOf(account, links, imports, lastDay.get(account.id))}
          />
        ))}
      </div>

      {links.some((l) => l.accounts.some((a) => a.account !== undefined || a.ignored)) && <Attachments links={links} />}
      {imports.length > 0 && (
        <details className="border-t px-3 py-2 text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {imports.length} relevé{imports.length > 1 ? 's' : ''} importé{imports.length > 1 ? 's' : ''}
          </summary>
          <ul className="-mx-4 mt-1 divide-y">
            {imports.map((record) => (
              <ImportRow key={record.id} record={record} />
            ))}
          </ul>
        </details>
      )}

      {choosing && <BankChoice bank={bank} onCancel={() => setChoosing(false)} />}
      <div className="flex flex-wrap gap-2 border-t px-3 py-2.5">
        {unmapped.length > 0 && link && !link.expired && (
          <Button size="sm" disabled={busy} onClick={() => void run(async () => (await attachAccounts(link)) && synchronize())}>
            Rattacher {unmapped.length > 1 ? `les ${unmapped.length} comptes` : 'le compte'}
          </Button>
        )}
        {link && (link.expired || ending) && (
          <Button size="sm" variant={link.expired ? 'default' : 'secondary'} disabled={busy} onClick={() => void run(() => connect(link.aspsp))}>
            Renouveler l'accès
          </Button>
        )}
        {!link && linkable && !choosing && (
          <Button size="sm" variant="secondary" onClick={() => setChoosing(true)}>
            Relier
          </Button>
        )}
        <Button size="sm" variant="secondary" onClick={onImport}>
          Importer un relevé
        </Button>
        {link && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              const ok = await confirm({
                title: `Retirer la liaison avec ${BANK_NAME[bank]} ?`,
                description: 'Ses opérations restent ; la banque ne sera plus lue.',
                confirmLabel: 'Retirer',
              })
              if (ok) void run(() => remove({ linkId: link.id }))
            }}
          >
            Retirer la liaison
          </Button>
        )}
      </div>
    </div>
  )
}

/** Comptes tels que la banque les présente, et le compte Budgette où vont leurs opérations. */
function Attachments({ links }: { links: Link[] }) {
  const stored = useSettings((s) => s.accounts)
  const transactions = useLedger((s) => s.transactions)
  const [busy, run] = useTask()
  const options = useMemo(
    () => knownAccounts(stored, transactions).map((a) => ({ value: a.id, label: `${a.name} · ${BANK_NAME[a.bank]}` })),
    [stored, transactions],
  )
  return (
    <details className="border-t px-3 py-2 text-xs">
      <summary className="cursor-pointer text-muted-foreground">Comptes lus à la banque</summary>
      <ul className="mt-2 space-y-1.5">
        {links.flatMap((l) =>
          l.accounts.flatMap((a) =>
            a.ignored
              ? [
                  <li key={`${l.id}:${a.uid}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 truncate">{a.proposal.name}</span>
                    <span className="text-muted-foreground">· ignorée, déjà dans le compte courant</span>
                  </li>,
                ]
              : a.account === undefined
              ? []
              : [
                  <li key={`${l.id}:${a.uid}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 truncate">{a.proposal.name}</span>
                    <span className="text-muted-foreground" aria-hidden>
                      →
                    </span>
                    <Picker
                      size="sm"
                      label={`Compte de ${a.proposal.name}`}
                      value={a.account}
                      options={
                        options.some((o) => o.value === a.account)
                          ? options
                          : [...options, { value: a.account, label: accountOf(a.account, stored).name }]
                      }
                      onChange={(account) =>
                        void (busy || run(() => convex.mutation(api.banks.mapAccounts, { linkId: l.id, accounts: [{ uid: a.uid, account }] })))
                      }
                    />
                  </li>,
                ],
          ),
        )}
      </ul>
    </details>
  )
}

/** Banques de l'API qui correspondent : une seule part directement, plusieurs se choisissent. */
function BankChoice({ bank, onCancel }: { bank?: Bank; onCancel: () => void }) {
  const available = useAction(api.banks.available)
  const [banks, setBanks] = useState<Available[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)
  const go = async (choice: Available) => {
    setLeaving(true)
    try {
      await connect(choice)
    } catch (e) {
      setLeaving(false)
      toast(errorMessage(e), { tone: 'error' })
    }
  }
  useEffect(() => {
    available()
      .then((list) => {
        const matching = list.filter((b) => !bank || b.bank === bank)
        setBanks(matching)
        if (matching.length === 1) void go(matching[0])
      })
      .catch((e) => setError(errorMessage(e)))
    // Une seule fois, à l'ouverture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div className="space-y-2 border-t px-3 py-3">
      {error && <p className="text-xs text-loss">{error}</p>}
      {!banks && !error && <p className="text-xs text-muted-foreground">Chargement des banques…</p>}
      {banks?.length === 0 && <p className="text-xs text-muted-foreground">Banque indisponible à la liaison.</p>}
      {leaving && <p className="text-xs text-muted-foreground">Redirection vers la banque…</p>}
      <div className="flex flex-wrap gap-2">
        {banks &&
          banks.length > 1 &&
          banks.map((b) => (
            <Button key={`${b.country}:${b.name}`} variant="secondary" size="sm" disabled={leaving} onClick={() => void go(b)}>
              {b.name}
              {b.beta && <span className="text-muted-foreground">· bêta</span>}
            </Button>
          ))}
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Annuler
        </Button>
      </div>
    </div>
  )
}

/** Nouvelle banque : la relier, ou importer un de ses relevés. */
function AddBank({ banks, linkable, onImport }: { banks: Bank[]; linkable: boolean; onImport: () => void }) {
  const [bank, setBank] = useState<Bank | null>(null)
  const [linking, setLinking] = useState(false)
  if (!bank) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed px-3 py-2.5">
        <Plus className="size-4 text-muted-foreground" aria-hidden />
        <span className="text-sm text-muted-foreground">Ajouter</span>
        {banks.map((b) => (
          <Button key={b} variant="secondary" size="sm" onClick={() => setBank(b)}>
            <span className={cn('size-2 rounded-full', BANK_DOT[b])} aria-hidden />
            {BANK_NAME[b]}
          </Button>
        ))}
      </div>
    )
  }
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <p className="flex items-center gap-2 px-3 pt-3 text-sm font-medium">
        <span className={cn('size-2 rounded-full', BANK_DOT[bank])} aria-hidden />
        {BANK_NAME[bank]}
      </p>
      {linking ? (
        <BankChoice bank={bank} onCancel={() => setLinking(false)} />
      ) : (
        <div className="flex flex-wrap gap-2 px-3 py-2.5">
          {linkable && (
            <Button size="sm" onClick={() => setLinking(true)}>
              Relier
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={onImport}>
            Importer un relevé
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setBank(null)}>
            Annuler
          </Button>
        </div>
      )}
    </div>
  )
}
