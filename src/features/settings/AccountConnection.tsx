import { useAction, useMutation } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { Link2, RefreshCw, Unlink } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { type Account, sameNumber } from '@/domain/accounts'
import { readLimit } from '@/domain/enableBanking'
import { errorMessage } from '@/features/copilot/errors'
import { useSettings } from '@/store/settings'
import { confirm } from '@/store/confirm'
import { toast } from '@/store/toast'
import { api } from '../../../convex/_generated/api'
import type { Connection } from './connection'

type Available = FunctionReturnType<typeof api.banks.available>[number]

/**
 * Retour arrière depuis la banque : le navigateur peut rendre la page telle qu'elle était partie
 * (cache de navigation), bouton grisé compris. Rien n'a changé côté serveur ; le bouton se libère.
 */
function useBackFromBank(reset: () => void) {
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) reset()
    }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [reset])
}

const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })

/**
 * « Connecter le compte » : relie la banque si besoin (un aller-retour chez elle ; le serveur, qui
 * sait quel compte attend, le connecte au retour), puis bascule le compte au jour de son dernier
 * relevé et lance la première synchronisation.
 */
export function ConnectButton({ account, connection }: { account: Account; connection: Connection }) {
  const listBanks = useAction(api.banks.available)
  const start = useAction(api.banks.start)
  const switchToBank = useMutation(api.banks.switchToBank)
  const sync = useAction(api.banks.sync)
  const [busy, setBusy] = useState(false)
  const [choices, setChoices] = useState<Available[] | null>(null)
  useBackFromBank(useCallback(() => setBusy(false), []))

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
      window.location.assign(await start({ name: bank.name, country: bank.country, account: account.id }))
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
  useBackFromBank(useCallback(() => setBusy(false), []))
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

/**
 * Délie le compte : il revient aux relevés CSV, et l'accès à la banque est rendu quand c'était
 * son dernier compte connecté. Le reconnecter retrouve les opérations déjà reçues.
 */
export function UnlinkButton({ account }: { account: Account & { syncFrom: string } }) {
  const unlink = useAction(api.banks.unlink)
  const accounts = useSettings((s) => s.accounts) ?? []
  const [busy, setBusy] = useState(false)
  const last = !accounts.some((a) => a.id !== account.id && a.syncFrom && a.bank === account.bank)
  const run = async () => {
    const ok = await confirm({
      title: `Délier « ${account.name} » ?`,
      description: `Ses opérations reçues de la banque depuis le ${longDay(account.syncFrom)} ne comptent plus : elles reviennent aux relevés CSV.${last ? ' L\'accès à la banque est rendu.' : ''}`,
      confirmLabel: 'Délier',
    })
    if (!ok) return
    setBusy(true)
    try {
      const { returned } = await unlink({ account: account.id })
      toast(`« ${account.name} » délié${returned ? ', accès à la banque rendu' : ''}`)
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button variant="outline" size="sm" disabled={busy} onClick={() => void run()}>
      <Unlink /> Délier
    </Button>
  )
}

const longDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })
