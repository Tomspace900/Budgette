import { getAuthUserId } from '@convex-dev/auth/server'
import { ConvexError } from 'convex/values'
import type { Id } from './_generated/dataModel'
import type { MutationCtx, QueryCtx } from './_generated/server'

/** Budgette n'a qu'un utilisateur : le propriétaire est le premier, et seul, compte créé. */
export async function ownerId(ctx: QueryCtx | MutationCtx): Promise<Id<'users'> | null> {
  const userId = await getAuthUserId(ctx)
  if (!userId) return null
  const first = await ctx.db.query('users').order('asc').first()
  return first?._id === userId ? userId : null
}

/** Le propriétaire, pour une tâche de fond qui tourne sans utilisateur connecté. */
export async function firstUserId(ctx: QueryCtx | MutationCtx): Promise<Id<'users'> | null> {
  return (await ctx.db.query('users').order('asc').first())?._id ?? null
}

/** À appeler en tête de chaque fonction qui lit ou écrit des données. */
export async function requireOwner(ctx: QueryCtx | MutationCtx): Promise<Id<'users'>> {
  const userId = await ownerId(ctx)
  if (!userId) throw new ConvexError('Accès refusé.')
  return userId
}

/** Site auquel les clés d'accès sont liées : l'adresse du front, donnée par `SITE_URL`. */
export function relyingParty(): { origin: string; rpID: string } {
  const site = process.env.SITE_URL
  if (!site) throw new ConvexError('La variable SITE_URL manque sur le déploiement.')
  const url = new URL(site)
  return { origin: url.origin, rpID: url.hostname }
}

/**
 * Adresses d'où le front peut appeler : celle de `SITE_URL` et sa jumelle avec ou sans `www.`,
 * puisque l'hébergeur sert souvent les deux et redirige de l'une à l'autre.
 */
export function allowedOrigins(): string[] {
  const { origin } = relyingParty()
  const url = new URL(origin)
  const twin = url.hostname.startsWith('www.') ? url.hostname.slice(4) : `www.${url.hostname}`
  if (/^(localhost|[\d.]+)$/.test(url.hostname)) return [origin]
  return [origin, `${url.protocol}//${twin}${url.port ? `:${url.port}` : ''}`]
}
