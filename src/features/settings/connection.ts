import { useQuery } from 'convex/react'
import { useEffect } from 'react'
import type { FunctionReturnType } from 'convex/server'
import { type Account, sameNumber } from '@/domain/accounts'
import { hasConnector } from '@/domain/banks'
import { accessState } from '@/domain/enableBanking'
import { errorMessage } from '@/features/copilot/errors'
import { isCancelled, takeBankReturn } from '@/lib/bankReturn'
import { convex, isDemo } from '@/lib/convex'
import { useSettings } from '@/store/settings'
import { toast } from '@/store/toast'
import { api } from '../../../convex/_generated/api'

type Status = FunctionReturnType<typeof api.banks.status>

/**
 * Lien d'un compte avec sa banque :
 * - `none` : pas de connecteur pour lui, il vit de ses relevés ;
 * - `available` : connecteur, banque pas encore reliée ;
 * - `mismatch` : banque reliée, mais aucun de ses comptes ne porte le numéro du compte ;
 * - `ready` : banque reliée, même numéro, pas encore basculé ;
 * - `connected` : basculé, ses opérations viennent de la banque.
 */
export type Connection =
  | { kind: 'none' }
  | { kind: 'available' }
  | { kind: 'mismatch'; numbers: string[] }
  | { kind: 'ready' }
  | {
      kind: 'connected'
      syncedAt?: string
      error?: string
      expired: boolean
      reads: string[]
      /** Fin de l'accès à la banque, et la banque à repasser pour le renouveler. */
      validUntil?: string
      aspsp?: { name: string; country: string }
    }

/** Banques reliées ; rien en démo. */
export function useBankStatus(): Status | undefined {
  return useQuery(api.banks.status, isDemo ? 'skip' : {})
}

export function connectionOf(account: Account, status: Status | undefined, now: string): Connection {
  const link = status?.links.find((l) => l.bank === account.bank)
  const live = link && link.validUntil >= now ? link : undefined
  const linked = live?.accounts.find((a) => !a.card && sameNumber(a.number, account.number))
  if (account.syncFrom) {
    return {
      kind: 'connected',
      syncedAt: linked?.syncedAt,
      error: linked?.error,
      expired: !linked,
      reads: linked?.reads ?? [],
      validUntil: link?.validUntil,
      aspsp: link && { name: link.name, country: link.country },
    }
  }
  if (!hasConnector(account) || !status?.configured) return { kind: 'none' }
  if (!live) return { kind: 'available' }
  if (linked) return { kind: 'ready' }
  return { kind: 'mismatch', numbers: live.accounts.flatMap((a) => (!a.card && a.number ? [a.number] : [])) }
}

/** Banques dont l'accès finit bientôt ou a fini, quand un compte basculé en dépend. */
export function accessAlerts(accounts: readonly Account[], status: Status | undefined, now: number) {
  return (status?.links ?? []).flatMap((link) => {
    if (!accounts.some((a) => a.syncFrom && a.bank === link.bank)) return []
    const access = accessState(link.validUntil, now)
    return access === 'valid' ? [] : [{ bank: link.bank, name: link.name, validUntil: link.validUntil, access }]
  })
}

const longDay = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`

/** Ce que dit le retour d'une banque sans accès : annulé, refusé, ou incomplet. */
function refusal(name: string, error: string | undefined, validUntil: string | undefined): string {
  const what = !error ? `${name} n'a pas donné accès` : isCancelled(error) ? `Connexion à ${name} annulée` : `${name} a refusé l'accès : ${error}`
  return validUntil ? `${what}. L'accès actuel reste valable jusqu'au ${longDay(validUntil)}.` : `${what}.`
}

type Completed = FunctionReturnType<typeof api.banks.complete>

/** Ce que dit un retour réussi : l'accès ouvert, le compte connecté, et ce qui manque. */
function completion({ name, validUntil, missing, connected }: Completed): { message: string; error: boolean } {
  const accountName = (id: string) => `« ${useSettings.getState().accounts?.find((a) => a.id === id)?.name ?? id} »`
  const lost = missing.length > 0 ? ` ${missing.map((n) => `« ${n} »`).join(', ')} n'y ${missing.length > 1 ? 'sont' : 'est'} plus.` : ''
  if (!connected) return { message: `Accès à ${name} jusqu'au ${longDay(validUntil)}.${lost}`, error: lost !== '' }
  const account = accountName(connected.account)
  if (!connected.from) return { message: `Accès à ${name} ouvert, mais ${account} n'est pas connecté : ${connected.error}${lost}`, error: true }
  if (connected.error) {
    return { message: `${account} connecté depuis le ${longDay(connected.from)}, première lecture en échec : ${connected.error}${lost}`, error: true }
  }
  return { message: `${account} connecté depuis le ${longDay(connected.from)} : ${plural(connected.added ?? 0, 'opération')}.${lost}`, error: lost !== '' }
}

/**
 * Retour de la banque après l'autorisation (lu au chargement, `lib/bankReturn.ts`), réussi ou non :
 * la session est gardée et le compte qui l'attendait est connecté, ou l'autorisation est oubliée.
 * Dans tous les cas, un toast dit ce qui s'est passé et ce qui reste valable.
 */
export function useBankReturn(): void {
  useEffect(() => {
    const back = takeBankReturn()
    if (!back) return
    const fail = (e: unknown) => toast(errorMessage(e), { tone: 'error' })
    if (!back.state) {
      toast(back.error ? refusal('La banque', back.error, undefined) : 'Retour de la banque incomplet : recommencer.', { tone: 'error' })
      return
    }
    if (!back.code || back.error) {
      const { error } = back
      convex
        .mutation(api.banks.abandon, { state: back.state })
        .then((auth) => toast(refusal(auth?.name ?? 'La banque', error, auth?.validUntil), { tone: error && isCancelled(error) ? 'default' : 'error' }))
        .catch(fail)
      return
    }
    convex
      .action(api.banks.complete, { code: back.code, state: back.state })
      .then((result) => {
        const { message, error } = completion(result)
        toast(message, error ? { tone: 'error' } : {})
      })
      .catch(fail)
  }, [])
}
