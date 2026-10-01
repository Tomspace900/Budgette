import { ConvexError } from 'convex/values'

/** Message lisible d'une erreur Convex ou réseau. */
export const errorMessage = (e: unknown) =>
  e instanceof ConvexError && typeof e.data === 'string' ? e.data : e instanceof Error ? e.message : String(e)
