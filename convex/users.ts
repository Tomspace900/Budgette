import { getAuthUserId } from '@convex-dev/auth/server'
import { v } from 'convex/values'
import { query } from './_generated/server'
import { ownerId } from './lib'

/** Identité de la session : connecté ou non, et autorisé ou non à voir les données. */
export const me = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      name: v.optional(v.string()),
      email: v.optional(v.string()),
      image: v.optional(v.string()),
      isOwner: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const user = await ctx.db.get(userId)
    if (!user) return null
    return {
      name: user.name,
      email: user.email,
      image: user.image,
      isOwner: (await ownerId(ctx)) === userId,
    }
  },
})

/** Vrai tant qu'aucun compte n'existe : l'écran d'accueil propose alors de créer le sien. */
export const needsSetup = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => (await ctx.db.query('users').first()) === null,
})
