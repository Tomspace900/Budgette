import { ConvexReactClient } from 'convex/react'

const url = import.meta.env.VITE_CONVEX_URL as string

/**
 * Mode démonstration, réservé au serveur de développement (`/?demo`) : l'application tourne
 * sur des relevés fictifs gardés en mémoire, sans compte ni écriture sur Convex. Il permet de
 * vérifier l'interface sans se connecter. En production, ce drapeau vaut toujours faux.
 */
export const isDemo =
  import.meta.env.DEV &&
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).has('demo')

/** Client Convex unique, partagé par React et par les stores. */
export const convex = new ConvexReactClient(url)

/** Écriture sur le serveur ; sans effet en mode démonstration. */
export const mutate: typeof convex.mutation = isDemo
  ? ((async () => null) as unknown as typeof convex.mutation)
  : convex.mutation.bind(convex)

/** Lecture ponctuelle sur le serveur (export CSV, sauvegarde) ; sans effet en mode démonstration. */
export const fetchQuery: typeof convex.query = isDemo
  ? ((async () => null) as unknown as typeof convex.query)
  : convex.query.bind(convex)

/** Adresse des routes HTTP du déploiement (copilote) : même nom, domaine `.convex.site`. */
export const convexSiteUrl =
  (import.meta.env.VITE_CONVEX_SITE_URL as string | undefined) ?? url.replace(/\.convex\.cloud$/, '.convex.site')

/** Une écriture refusée par le serveur est signalée ; la prochaine synchronisation rétablit l'affichage. */
export function reportSyncError(error: unknown): void {
  console.error('Synchronisation Convex :', error)
}
