import { ConvexReactClient } from 'convex/react'

const url = import.meta.env.VITE_CONVEX_URL as string

/** Client Convex unique, partagé par React et par les stores. */
export const convex = new ConvexReactClient(url)

/** Adresse des routes HTTP du déploiement (copilote) : même nom, domaine `.convex.site`. */
export const convexSiteUrl =
  (import.meta.env.VITE_CONVEX_SITE_URL as string | undefined) ?? url.replace(/\.convex\.cloud$/, '.convex.site')

/** Une écriture refusée par le serveur est signalée ; la prochaine synchronisation rétablit l'affichage. */
export function reportSyncError(error: unknown): void {
  console.error('Synchronisation Convex :', error)
}
