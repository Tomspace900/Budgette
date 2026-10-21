import { useQuery } from 'convex/react'
import { useEffect } from 'react'
import type { FunctionReturnType } from 'convex/server'
import { type Account, hasConnector, sameNumber } from '@/domain/accounts'
import { accessState } from '@/domain/enableBanking'
import { errorMessage } from '@/features/copilot/errors'
import { takeBankReturn } from '@/lib/bankReturn'
import { convex, isDemo } from '@/lib/convex'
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
    return access === 'valid' ? [] : [{ bank: link.bank, validUntil: link.validUntil, access }]
  })
}

/**
 * Retour de la banque après l'autorisation (lu au chargement, `lib/bankReturn.ts`) : la session est
 * gardée, et le compte qui attendait sa connexion la reprend (`ConnectButton`).
 */
export function useBankReturn(): void {
  useEffect(() => {
    const back = takeBankReturn()
    if (!back) return
    if (!back.code) {
      toast(`La banque n'a pas donné accès${back.error ? ` : ${back.error}` : ''}.`, { tone: 'error' })
      return
    }
    convex.action(api.banks.complete, { code: back.code, state: back.state }).catch((e: unknown) => toast(errorMessage(e), { tone: 'error' }))
  }, [])
}
