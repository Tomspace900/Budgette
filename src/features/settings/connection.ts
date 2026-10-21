import { useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { type Account, hasConnector, sameNumber } from '@/domain/accounts'
import { isDemo } from '@/lib/convex'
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
  | { kind: 'connected'; syncedAt?: string; error?: string; expired: boolean; reads: string[] }

/** Banques reliées ; rien en démo. */
export function useBankStatus(): Status | undefined {
  return useQuery(api.banks.status, isDemo ? 'skip' : {})
}

export function connectionOf(account: Account, status: Status | undefined, now: string): Connection {
  const link = status?.links.find((l) => l.bank === account.bank)
  const live = link && link.validUntil >= now ? link : undefined
  const linked = live?.accounts.find((a) => !a.card && sameNumber(a.number, account.number))
  if (account.syncFrom) return { kind: 'connected', syncedAt: linked?.syncedAt, error: linked?.error, expired: !linked, reads: linked?.reads ?? [] }
  if (!hasConnector(account) || !status?.configured) return { kind: 'none' }
  if (!live) return { kind: 'available' }
  if (linked) return { kind: 'ready' }
  return { kind: 'mismatch', numbers: live.accounts.flatMap((a) => (!a.card && a.number ? [a.number] : [])) }
}
