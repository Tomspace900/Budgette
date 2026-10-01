import { useSyncExternalStore } from 'react'

/** Vrai tant que la requête média correspond ; suit les changements de taille de fenêtre. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
  )
}

/** Ordinateur : la barre latérale remplace la barre basse (point de rupture `md` de Tailwind). */
export const useIsDesktop = () => useMediaQuery('(min-width: 768px)')
