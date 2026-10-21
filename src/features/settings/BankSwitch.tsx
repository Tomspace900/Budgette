import { useAction, useMutation, useQuery } from 'convex/react'
import { useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { inputClass } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { type Account, hasConnector, sameNumber } from '@/domain/accounts'
import { aroundSwitch, proposedSwitch } from '@/domain/enableBanking'
import type { Transaction } from '@/domain/types'
import { errorMessage } from '@/features/copilot/errors'
import { isDemo } from '@/lib/convex'
import { cn } from '@/lib/utils'
import { useSettings } from '@/store/settings'
import { toast } from '@/store/toast'
import { api } from '../../../convex/_generated/api'

const DAY_MS = 86_400_000
/** Jours montrés de part et d'autre de la date de bascule. */
const AROUND = 3

const today = () => new Date().toISOString().slice(0, 10)
const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
const day = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' })

/**
 * Banque reliée, sous un compte qui a un connecteur : rattachement par le numéro, choix de la date
 * de bascule après comparaison avec les relevés, puis synchronisation.
 */
export function BankSwitch({ account, transactions }: { account: Account; transactions: Transaction[] }) {
  // En démo, pas de banque reliée.
  const status = useQuery(api.banks.status, isDemo ? 'skip' : {})
  const [now] = useState(() => new Date().toISOString())
  const link = status?.links.find((l) => l.bank === account.bank)
  if (!link || !hasConnector(account)) return null
  if (link.validUntil < now) {
    return <p className="col-start-2 text-xs text-muted-foreground">Accès à {link.name} expiré : relire la banque pour synchroniser.</p>
  }
  const linked = link.accounts.find((a) => !a.card && sameNumber(a.number, account.number))
  if (!linked) return <Attach account={account} numbers={link.accounts.flatMap((a) => (!a.card && a.number ? [a.number] : []))} />
  if (account.syncFrom) return <Synced account={account} syncedAt={linked.syncedAt} error={linked.error} />
  return <Switch account={account} transactions={transactions} />
}

/**
 * Aucun compte de la banque au numéro du compte : celui que la banque donne peut le remplacer,
 * pour un numéro mal appris d'un relevé ou pas encore appris.
 */
function Attach({ account, numbers }: { account: Account; numbers: string[] }) {
  const accounts = useSettings((s) => s.accounts) ?? []
  const updateAccount = useSettings((s) => s.updateAccount)
  // Un numéro déjà porté par un autre compte déclaré n'est pas à prendre.
  const free = numbers.filter((n) => !accounts.some((a) => a.id !== account.id && sameNumber(a.number, n)))
  if (free.length === 0) return null
  return (
    <ul className="col-start-2 space-y-1 text-xs">
      {free.map((number) => (
        <li key={number} className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-muted-foreground">
            La banque a le compte n° <span className="num">{number}</span>
            {account.number && (
              <>
                {', pas le n° '}
                <span className="num">{account.number}</span>
              </>
            )}
          </span>
          <Button variant="outline" size="sm" onClick={() => updateAccount(account.id, { number })}>
            Rattacher ce compte
          </Button>
        </li>
      ))}
    </ul>
  )
}

function Synced({ account, syncedAt, error }: { account: Account; syncedAt?: string; error?: string }) {
  const sync = useAction(api.banks.sync)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      const { added } = await sync({ account: account.id })
      toast(added > 0 ? `${added} opération${added > 1 ? 's' : ''} ajoutée${added > 1 ? 's' : ''}` : 'Aucune nouvelle opération')
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="col-start-2 flex flex-wrap items-center justify-between gap-2 text-xs">
      <p className={error ? 'text-destructive' : 'text-muted-foreground'}>
        {error ??
          (syncedAt ? (
            <>
              Synchronisé le <span className="num">{day(syncedAt)}</span>
            </>
          ) : (
            'Jamais synchronisé'
          ))}
      </p>
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run()}>
        Synchroniser
      </Button>
    </div>
  )
}

/** Choix de la date de bascule : les opérations des deux sources autour d'elle, puis validation. */
function Switch({ account, transactions }: { account: Account; transactions: Transaction[] }) {
  const compare = useAction(api.banks.compare)
  const setSwitch = useMutation(api.banks.setSwitch)
  const sync = useAction(api.banks.sync)
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState(() => proposedSwitch(account.id, transactions, today()))
  const [read, setRead] = useState<{ from: string; transactions: Transaction[] } | null>(null)
  const [busy, setBusy] = useState(false)
  // Une date plus ancienne que la lecture demande de relire la banque.
  const covered = read !== null && shiftDay(date, -AROUND) >= read.from
  const rows = useMemo(() => (covered ? aroundSwitch(transactions, read.transactions, date, AROUND) : []), [covered, transactions, read, date])
  const hidden = transactions.filter((t) => t.bookedOn >= date).length

  const run = async (task: () => Promise<void>) => {
    setBusy(true)
    try {
      await task()
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  const load = () =>
    run(async () => {
      const from = shiftDay(date, -AROUND)
      setRead({ from, transactions: await compare({ account: account.id, from }) })
    })
  const confirm = () =>
    run(async () => {
      await setSwitch({ account: account.id, from: date })
      const { added } = await sync({ account: account.id })
      toast(`Bascule au ${day(date)} : ${added} opération${added > 1 ? 's' : ''} de la banque`)
    })

  if (!open) {
    return (
      <div className="col-start-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <p className="text-muted-foreground">Banque reliée, même numéro</p>
        <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
          Basculer sur la banque
        </Button>
      </div>
    )
  }

  return (
    <div className="col-start-2 space-y-2 rounded-lg border p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">Banque à partir du</span>
          <input
            type="date"
            aria-label="Date de bascule"
            value={date}
            max={today()}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className={cn(inputClass, 'h-9 w-40')}
          />
        </label>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void load()}>
          {read ? 'Relire' : 'Comparer'}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Annuler
        </Button>
      </div>
      {hidden > 0 && (
        <p className="text-warn">
          <span className="num">{hidden}</span> opération{hidden > 1 ? 's' : ''} des relevés à partir de cette date ne compteront
          plus.
        </p>
      )}
      {read && !covered && <p className="text-muted-foreground">Date avant la lecture : relire la banque.</p>}
      {covered && (
        <ul className="divide-y rounded-md border">
          {rows.length === 0 && <li className="px-2 py-2 text-muted-foreground">Aucune opération autour de cette date.</li>}
          {rows.map((row) => (
            <li key={`${row.source}:${row.tx.id}`} className={cn('flex items-baseline gap-2 px-2 py-1.5', !row.kept && 'opacity-50')}>
              <span className="num w-14 shrink-0">{day(row.tx.bookedOn)}</span>
              <span className="w-12 shrink-0 text-muted-foreground">{row.source === 'bank' ? 'banque' : 'relevé'}</span>
              <span className={cn('min-w-0 flex-1 truncate', !row.kept && 'line-through')}>{row.tx.label}</span>
              {!row.twin && <span className="shrink-0 text-warn">seule</span>}
              <Amount cents={row.tx.amount} tone="auto" />
            </li>
          ))}
        </ul>
      )}
      {covered && (
        <Button size="sm" disabled={busy} onClick={() => void confirm()}>
          Basculer au {day(date)}
        </Button>
      )}
    </div>
  )
}
