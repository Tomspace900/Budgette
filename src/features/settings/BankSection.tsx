import { useAction, useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { type Account, type AccountChoice, BANK_DOT, BANK_NAME, accountOf, defaultChoices, knownAccounts, proposeAccounts } from '@/domain/accounts'
import { errorMessage } from '@/features/copilot/errors'
import { takeBankReturn } from '@/lib/bankReturn'
import { convex } from '@/lib/convex'
import { cn } from '@/lib/utils'
import { askAccounts } from '@/store/accountPrompt'
import { confirm } from '@/store/confirm'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { toast } from '@/store/toast'
import { api } from '../../../convex/_generated/api'
import { Section } from './parts'

type Status = FunctionReturnType<typeof api.banks.status>
type Link = Status['links'][number]
type Available = FunctionReturnType<typeof api.banks.available>[number]

/** Un accès qui finit dans moins de ce nombre de jours se propose au renouvellement. */
const RENEW_DAYS = 14

const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })
const moment = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const added = (n: number) => `${n} opération${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''}`

/**
 * Rattache aux comptes Budgette les comptes de la banque qui ne le sont pas encore, comme pour un
 * relevé : reconnus par leur numéro, sinon confirmés. `false` : la question a été fermée.
 */
async function attachAccounts(link: Link): Promise<boolean> {
  const pending = link.accounts.filter((a) => a.account === undefined)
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

/** Banques reliées par Enable Banking : accès, comptes rattachés, dernière lecture. */
export function BankSection() {
  useBankReturn()
  const status = useQuery(api.banks.status)
  const [syncing, setSyncing] = useState(false)
  const [choosing, setChoosing] = useState(false)
  if (!status) return null

  if (!status.configured) {
    return (
      <Section title="Banques reliées" action={<span className="text-xs text-warn">À configurer</span>}>
        <div className="space-y-2 px-3 py-3 text-xs">
          <pre className="num overflow-x-auto rounded-lg border bg-background px-3 py-2">
            {`pnpm exec convex env set ENABLE_BANKING_APP_ID <id> --prod
pnpm exec convex env set ENABLE_BANKING_PRIVATE_KEY --prod < <id>.pem`}
          </pre>
          <p className="text-muted-foreground">
            Adresse de retour : <span className="num break-all text-foreground">{status.redirectUrl}</span>
          </p>
        </div>
      </Section>
    )
  }

  const sync = async () => {
    setSyncing(true)
    try {
      await synchronize()
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    } finally {
      setSyncing(false)
    }
  }

  return (
    <Section
      title="Banques reliées"
      action={
        status.links.some((l) => !l.expired) && (
          <Button variant="ghost" size="sm" disabled={syncing} onClick={() => void sync()}>
            <RefreshCw className={cn(syncing && 'animate-spin')} /> {syncing ? 'Synchronisation…' : 'Synchroniser'}
          </Button>
        )
      }
    >
      {status.links.map((link) => (
        <LinkRow key={link.id} link={link} />
      ))}
      {choosing ? (
        <BankChoice onCancel={() => setChoosing(false)} />
      ) : (
        <button
          type="button"
          onClick={() => setChoosing(true)}
          className="flex min-h-12 w-full items-center px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-accent"
        >
          Relier une banque
        </button>
      )}
    </Section>
  )
}

/** Part vers la banque choisie, qui renverra ici une fois l'accès donné. */
async function connect(bank: { name: string; country: string; maxValidity?: number }): Promise<void> {
  const url = await convex.action(api.banks.start, { name: bank.name, country: bank.country, maxValidity: bank.maxValidity })
  window.location.assign(url)
}

function BankChoice({ onCancel }: { onCancel: () => void }) {
  const available = useAction(api.banks.available)
  const [banks, setBanks] = useState<Available[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    available()
      .then(setBanks)
      .catch((e) => setError(errorMessage(e)))
  }, [available])
  return (
    <div className="space-y-2 px-3 py-3">
      {error && <p className="text-xs text-loss">{error}</p>}
      {!banks && !error && <p className="text-xs text-muted-foreground">Chargement des banques…</p>}
      {banks?.length === 0 && <p className="text-xs text-muted-foreground">Aucune banque prise en charge.</p>}
      <div className="flex flex-wrap gap-2">
        {banks?.map((bank) => (
          <Button
            key={`${bank.country}:${bank.name}`}
            variant="secondary"
            size="sm"
            disabled={leaving}
            onClick={async () => {
              setLeaving(true)
              try {
                await connect(bank)
              } catch (e) {
                setLeaving(false)
                toast(errorMessage(e), { tone: 'error' })
              }
            }}
          >
            <span className={cn('size-2 rounded-full', BANK_DOT[bank.bank])} aria-hidden />
            {bank.name}
            {bank.beta && <span className="text-muted-foreground">· bêta</span>}
          </Button>
        ))}
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Annuler
        </Button>
      </div>
    </div>
  )
}

function LinkRow({ link }: { link: Link }) {
  const accounts = useSettings((s) => s.accounts)
  const remove = useMutation(api.banks.remove)
  const [busy, setBusy] = useState(false)
  const [now] = useState(() => Date.now())
  const unmapped = link.accounts.filter((a) => a.account === undefined).length
  const ending = !link.expired && Date.parse(link.validUntil) - now < RENEW_DAYS * 86_400_000
  const transactions = useLedger((s) => s.transactions)
  const known = knownAccounts(accounts, transactions)
  const options = known.map((a) => ({ value: a.id, label: `${a.name} · ${BANK_NAME[a.bank]}` }))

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

  return (
    <div className="space-y-1.5 px-3 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <span className={cn('size-2 shrink-0 rounded-full', BANK_DOT[link.bank])} aria-hidden />
          <span className="truncate">{link.aspsp.name}</span>
        </p>
        <p className={cn('num shrink-0 text-xs', link.expired ? 'text-loss' : ending ? 'text-warn' : 'text-muted-foreground')}>
          {link.expired ? 'Accès expiré' : `jusqu'au ${day(link.validUntil)}`}
        </p>
      </div>
      {/* Chaque compte de la banque, le compte Budgette où vont ses opérations, et depuis quand. */}
      <ul className="space-y-1.5 py-1">
        {link.accounts.flatMap((a) =>
          a.account === undefined
            ? []
            : [
                <li key={a.uid} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="min-w-0 truncate">{a.proposal.name}</span>
                  <span className="text-muted-foreground" aria-hidden>
                    →
                  </span>
                  <Picker
                    size="sm"
                    label={`Compte de ${a.proposal.name}`}
                    value={a.account}
                    options={options.some((o) => o.value === a.account) ? options : [...options, { value: a.account, label: accountOf(a.account, accounts).name }]}
                    onChange={(account) => void run(() => convex.mutation(api.banks.mapAccounts, { linkId: link.id, accounts: [{ uid: a.uid, account }] }))}
                  />
                  {a.from && <span className="num text-muted-foreground">depuis le {day(a.from)}</span>}
                </li>,
              ],
        )}
      </ul>
      {link.lastSyncAt && (
        <p className="text-xs text-muted-foreground">
          Lue le <span className="num">{moment(link.lastSyncAt)}</span>
          {link.lastAdded !== undefined && link.lastAdded > 0 && <> · {added(link.lastAdded)}</>}
        </p>
      )}
      {link.lastError && !link.expired && <p className="text-xs text-loss">{link.lastError}</p>}
      <div className="flex flex-wrap gap-2 pt-1">
        {unmapped > 0 && !link.expired && (
          <Button size="sm" disabled={busy} onClick={() => void run(async () => (await attachAccounts(link)) && synchronize())}>
            Rattacher {unmapped > 1 ? `les ${unmapped} comptes` : 'le compte'}
          </Button>
        )}
        {(link.expired || ending) && (
          <Button size="sm" variant={link.expired ? 'default' : 'secondary'} disabled={busy} onClick={() => void run(() => connect(link.aspsp))}>
            Renouveler l'accès
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={async () => {
            const ok = await confirm({
              title: `Retirer ${link.aspsp.name} ?`,
              description: `Ses opérations restent ; ${BANK_NAME[link.bank]} ne sera plus lue.`,
              confirmLabel: 'Retirer',
            })
            if (ok) void run(() => remove({ linkId: link.id }))
          }}
        >
          Retirer
        </Button>
      </div>
    </div>
  )
}
