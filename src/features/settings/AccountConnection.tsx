import { useAction, useMutation } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { Link2, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { type Account, sameNumber } from '@/domain/accounts'
import { readLimit } from '@/domain/enableBanking'
import { errorMessage } from '@/features/copilot/errors'
import { useSettings } from '@/store/settings'
import { toast } from '@/store/toast'
import { api } from '../../../convex/_generated/api'
import type { Connection } from './connection'

type Available = FunctionReturnType<typeof api.banks.available>[number]

/** Compte à connecter dès le retour de la banque : l'aller-retour recharge la page. */
const PENDING_KEY = 'budgette:connect'

function pendingAccount(): string | null {
  try {
    return sessionStorage.getItem(PENDING_KEY)
  } catch {
    return null
  }
}

function setPendingAccount(id: string | null) {
  try {
    if (id) sessionStorage.setItem(PENDING_KEY, id)
    else sessionStorage.removeItem(PENDING_KEY)
  } catch {
    // Stockage refusé : il faudra appuyer une seconde fois au retour.
  }
}

const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })

/**
 * « Connecter le compte » : relie la banque si besoin (un aller-retour chez elle, qui reprend ici au
 * retour), puis bascule le compte au jour de son dernier relevé et lance la première synchronisation.
 */
export function ConnectButton({ account, connection }: { account: Account; connection: Connection }) {
  const listBanks = useAction(api.banks.available)
  const start = useAction(api.banks.start)
  const switchToBank = useMutation(api.banks.switchToBank)
  const sync = useAction(api.banks.sync)
  const [busy, setBusy] = useState(false)
  const [choices, setChoices] = useState<Available[] | null>(null)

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
  const authorize = (bank: Available) =>
    run(async () => {
      setPendingAccount(account.id)
      window.location.assign(await start({ name: bank.name, country: bank.country }))
    })
  const connect = () =>
    run(async () => {
      const from = await switchToBank({ account: account.id })
      const { added } = await sync({ account: account.id })
      toast(`Connecté depuis le ${day(from)} : ${added} opération${added > 1 ? 's' : ''}`)
    })
  const onClick = () => {
    if (connection.kind === 'ready') return void connect()
    void run(async () => {
      // Une banque peut avoir plusieurs entrées (Caisse d'Épargne : une par région).
      const banks = (await listBanks({})).filter((b) => b.bank === account.bank)
      if (banks.length === 0) throw new Error("Cette banque n'est pas proposée par Enable Banking.")
      if (banks.length === 1) await authorize(banks[0])
      else setChoices(banks)
    })
  }

  // Retour de la banque : la connexion commencée reprend d'elle-même.
  useEffect(() => {
    if (connection.kind !== 'ready' || pendingAccount() !== account.id) return
    setPendingAccount(null)
    void connect()
    // `connect` change à chaque rendu ; seul l'état de la connexion compte ici.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.kind, account.id])

  if (choices) {
    return (
      <div className="flex flex-wrap justify-end gap-1">
        {choices.map((b) => (
          <Button key={`${b.name}:${b.country}`} variant="outline" size="sm" disabled={busy} onClick={() => void authorize(b)}>
            {b.name}
          </Button>
        ))}
        <Button variant="ghost" size="sm" onClick={() => setChoices(null)}>
          Annuler
        </Button>
      </div>
    )
  }
  return (
    <Button size="sm" disabled={busy} onClick={onClick}>
      <Link2 /> Connecter<span className="hidden sm:inline"> le compte</span>
    </Button>
  )
}

/**
 * Renouvelle l'accès à la banque : un aller-retour chez elle, qui garde les rattachements et la
 * date de bascule des comptes (ils se retrouvent par leur numéro).
 */
export function RenewButton({ aspsp }: { aspsp: { name: string; country: string } }) {
  const start = useAction(api.banks.start)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      window.location.assign(await start(aspsp))
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
      setBusy(false)
    }
  }
  return (
    <Button variant="outline" size="sm" disabled={busy} onClick={() => void run()}>
      <Link2 /> Renouveler
    </Button>
  )
}

/** Relit le compte à la banque. */
export function SyncButton({ account, reads }: { account: Account; reads: string[] }) {
  const sync = useAction(api.banks.sync)
  const [busy, setBusy] = useState(false)
  // Grisé tant qu'une lecture viendrait trop tôt ; réactivé de lui-même à l'heure dite.
  const [now, setNow] = useState(() => Date.now())
  const { blockedUntil } = readLimit(reads, now)
  useEffect(() => {
    if (!blockedUntil) return
    const timer = setTimeout(() => setNow(Date.now()), blockedUntil - now + 1000)
    return () => clearTimeout(timer)
  }, [blockedUntil, now])
  const run = async () => {
    setBusy(true)
    try {
      const { added } = await sync({ account: account.id })
      toast(added > 0 ? `${added} opération${added > 1 ? 's' : ''} ajoutée${added > 1 ? 's' : ''}` : 'Aucune nouvelle opération')
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    } finally {
      setBusy(false)
      setNow(Date.now())
    }
  }
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={`Synchroniser ${account.name}`}
      disabled={busy || blockedUntil !== undefined}
      onClick={() => void run()}
    >
      <RefreshCw className={busy ? 'animate-spin' : undefined} />
    </Button>
  )
}

/**
 * Aucun compte de la banque au numéro du compte : celui que la banque donne peut le remplacer,
 * pour un numéro mal appris d'un relevé ou pas encore appris.
 */
export function AttachLine({ account, numbers }: { account: Account; numbers: string[] }) {
  const accounts = useSettings((s) => s.accounts) ?? []
  const updateAccount = useSettings((s) => s.updateAccount)
  // Un numéro déjà porté par un autre compte déclaré n'est pas à prendre.
  const free = numbers.filter((n) => !accounts.some((a) => a.id !== account.id && sameNumber(a.number, n)))
  if (free.length === 0) return null
  return (
    <ul className="space-y-1 text-xs">
      {free.map((number) => (
        <li key={number} className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-warn">
            La banque a le n° <span className="num">{number}</span>
            {account.number && (
              <>
                {', pas le n° '}
                <span className="num">{account.number}</span>
              </>
            )}
          </span>
          <Button variant="outline" size="sm" onClick={() => updateAccount(account.id, { number })}>
            <Link2 /> Rattacher
          </Button>
        </li>
      ))}
    </ul>
  )
}
