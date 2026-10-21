/**
 * Retour d'une banque après l'autorisation Enable Banking (`?code=…&state=…`, ou `?error=…`) : lu
 * et retiré de l'adresse au chargement, avant que la navigation de l'app ne la recopie dans son
 * historique. Réglages → Données le traite une fois l'utilisateur connecté.
 */
export interface BankReturn {
  /** Absent d'un retour incomplet : l'autorisation ne se retrouve pas. */
  state?: string
  code?: string
  error?: string
}

function read(): BankReturn | null {
  if (typeof window === 'undefined') return null
  const params = new URLSearchParams(window.location.search)
  // La banque renvoie sur Réglages → Données (`convex/banks.ts`, `RETURN_PATH`), seule adresse lue.
  if (window.location.pathname.replace(/\/+$/, '') !== '/reglages/donnees') return null
  if (!['code', 'state', 'error'].some((key) => params.has(key))) return null
  const result: BankReturn = {
    state: params.get('state') ?? undefined,
    code: params.get('code') ?? undefined,
    error: params.get('error_description') ?? params.get('error') ?? undefined,
  }
  for (const key of ['code', 'state', 'error', 'error_description']) params.delete(key)
  const query = params.toString()
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`)
  return result
}

let pending = read()

/** Le retour en attente, rendu une seule fois. */
export function takeBankReturn(): BankReturn | null {
  const result = pending
  pending = null
  return result
}

/** Retour d'une autorisation que l'utilisateur a abandonnée chez la banque, plutôt que refusée par elle. */
export const isCancelled = (error: string): boolean => /access_denied|cancel|annul/i.test(error)
