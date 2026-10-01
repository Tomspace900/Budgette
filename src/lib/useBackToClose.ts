import { useEffect, useRef } from 'react'
import { type BackNavigation, createBackNavigation } from './backNavigation'

/** Écrans de l'application ; l'accueil est celui où le geste retour quitte l'app. */
export type View = 'overview' | 'transactions' | 'savings' | 'settings' | 'import'

/** Adresse de chaque écran : un rechargement rouvre celui où l'on était. */
const PATHS: Record<View, string> = {
  overview: '/',
  transactions: '/operations',
  savings: '/epargne',
  settings: '/reglages',
  import: '/import',
}

export const navigation: BackNavigation<View> = createBackNavigation<View>(window, 'overview', PATHS)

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
