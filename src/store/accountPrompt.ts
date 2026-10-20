import { create } from 'zustand'
import type { Account, StatementAccount } from '@/domain/accounts'
import type { AccountId } from '@/domain/types'

/** Compte choisi pour un compte de relevé inconnu : un compte déclaré, ou un compte à déclarer. */
export type AccountChoice = { key: string; account: AccountId } | { key: string; declare: Omit<Account, 'id'> }

export interface AccountRequest {
  fileName: string
  /** Comptes du relevé qu'aucun compte déclaré n'a retrouvés. */
  unknown: StatementAccount[]
  /** Comptes déclarés. */
  accounts: Account[]
  resolve: (choices: AccountChoice[] | null) => void
}

export const useAccountPrompt = create<{ request: AccountRequest | null; open: boolean }>()(() => ({
  request: null,
  open: false,
}))

/**
 * Demande, pour chaque compte inconnu d'un relevé, le compte déclaré auquel il correspond ou le
 * compte à déclarer. `null` : le fichier n'est pas importé.
 */
export function askAccounts(options: Omit<AccountRequest, 'resolve'>): Promise<AccountChoice[] | null> {
  return new Promise((resolve) => useAccountPrompt.setState({ request: { ...options, resolve }, open: true }))
}

/** Ferme la demande en cours ; elle reste affichée le temps de l'animation de fermeture. */
export function answerAccounts(choices: AccountChoice[] | null): void {
  const { request, open } = useAccountPrompt.getState()
  if (!open) return
  useAccountPrompt.setState({ open: false })
  request?.resolve(choices)
}
