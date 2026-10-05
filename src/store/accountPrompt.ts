import { create } from 'zustand'
import type { Account, AccountChoice, AccountProposal } from '@/domain/accounts'

export interface AccountRequest {
  fileName: string
  /** Comptes lus que l'import n'a pas retrouvés à coup sûr. */
  proposals: AccountProposal[]
  /** Comptes connus, auxquels un compte lu peut correspondre. */
  known: Account[]
  resolve: (choices: AccountChoice[] | null) => void
}

export const useAccountPrompt = create<{ request: AccountRequest | null; open: boolean }>()(() => ({
  request: null,
  open: false,
}))

/**
 * Demande à quel compte correspond chaque compte lu non reconnu, ou son nom et son type s'il est
 * nouveau. `null` : le fichier n'est pas importé.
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
