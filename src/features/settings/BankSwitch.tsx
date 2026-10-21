import { useAction, useMutation, useQuery } from 'convex/react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { type Account, hasConnector, sameNumber } from '@/domain/accounts'
import { errorMessage } from '@/features/copilot/errors'
import { isDemo } from '@/lib/convex'
import { useSettings } from '@/store/settings'
import { toast } from '@/store/toast'
import { api } from '../../../convex/_generated/api'

const day = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' })

/**
 * Banque reliée, sous un compte qui a un connecteur : rattachement par le numéro, bascule au jour
 * du dernier relevé, puis synchronisation.
 */
export function BankSwitch({ account }: { account: Account }) {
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
  return <Switch account={account} />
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

/** Bascule au jour du dernier relevé, calculée par le serveur, puis première synchronisation. */
function Switch({ account }: { account: Account }) {
  const switchToBank = useMutation(api.banks.switchToBank)
  const sync = useAction(api.banks.sync)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      const from = await switchToBank({ account: account.id })
      const { added } = await sync({ account: account.id })
      toast(`Banque depuis le ${day(from)} : ${added} opération${added > 1 ? 's' : ''}`)
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="col-start-2 flex flex-wrap items-center justify-between gap-2 text-xs">
      <p className="text-muted-foreground">Banque reliée, même numéro</p>
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run()}>
        Relier à la banque
      </Button>
    </div>
  )
}
