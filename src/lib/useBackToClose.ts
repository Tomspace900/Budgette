import { useEffect, useRef } from 'react'
import { type BackNavigation, createBackNavigation } from './backNavigation'

/** Écrans de l'application ; l'accueil est celui où le geste retour quitte l'app. */
export type View = 'overview' | 'transactions' | 'savings' | 'copilot' | 'settings' | 'import'

export const navigation: BackNavigation<View> = createBackNavigation<View>(window, 'overview')

/** Tant que `open` est vrai, le geste retour du système appelle `close` au lieu de changer d'écran. */
export function useBackToClose(open: boolean, close: () => void): void {
  const closeRef = useRef(close)
  useEffect(() => {
    closeRef.current = close
  })
  useEffect(() => {
    if (!open) return
    const overlay = navigation.openOverlay(() => closeRef.current())
    return () => overlay.dismiss()
  }, [open])
}
