import { create } from 'zustand'

export interface ConfirmRequest {
  title: string
  description?: string
  /** Libellé du bouton qui confirme, par exemple « Tout effacer ». */
  confirmLabel: string
  resolve: (confirmed: boolean) => void
}

export const useConfirm = create<{ request: ConfirmRequest | null; open: boolean }>()(() => ({
  request: null,
  open: false,
}))

/**
 * Demande confirmation avant une action irréversible. Une action qu'on peut défaire n'en a pas
 * besoin : elle se fait tout de suite, avec « Annuler » dans un toast.
 */
export function confirm(options: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => useConfirm.setState({ request: { ...options, resolve }, open: true }))
}

/** Ferme la demande en cours ; elle reste affichée le temps de l'animation de fermeture. */
export function answerConfirm(confirmed: boolean): void {
  const { request, open } = useConfirm.getState()
  if (!open) return
  useConfirm.setState({ open: false })
  request?.resolve(confirmed)
}
