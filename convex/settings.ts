import { v } from 'convex/values'
import type { Id } from './_generated/dataModel'
import { internalMutation, mutation, query, type QueryCtx } from './_generated/server'
import { requireOwner } from './lib'
import { settingsFields } from './schema'

const settings = v.object(settingsFields)

/** Document de réglages du propriétaire. */
export async function settingsDoc(ctx: QueryCtx, userId: Id<'users'>) {
  return await ctx.db
    .query('settings')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique()
}

/** Réglages du budget, ou `null` tant que rien n'a été modifié (l'app utilise alors ses valeurs par défaut). */
export const get = query({
  args: {},
  returns: v.union(settings, v.null()),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const doc = await settingsDoc(ctx, userId)
    if (!doc) return null
    const { _id, _creationTime, userId: _owner, ...rest } = doc
    return rest
  },
})

/** Remplace l'ensemble des réglages : le document est petit et toujours envoyé entier. */
export const save = mutation({
  args: { settings },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireOwner(ctx)
    const doc = await settingsDoc(ctx, userId)
    if (doc) await ctx.db.replace(doc._id, { userId, ...args.settings })
    else await ctx.db.insert('settings', { userId, ...args.settings })
    return null
  },
})

/**
 * Dépose des réglages pour le propriétaire depuis la ligne de commande (`pnpm seed`).
 * Sert à installer ses réglages personnels, gardés hors du dépôt, sur un déploiement neuf.
 */
export const seed = internalMutation({
  args: { settings, overwrite: v.optional(v.boolean()) },
  returns: v.string(),
  handler: async (ctx, args) => {
    const owner = await ctx.db.query('users').order('asc').first()
    if (!owner) return "Aucun compte : créez-le d'abord dans l'application."
    const doc = await settingsDoc(ctx, owner._id)
    if (doc && !args.overwrite) return 'Des réglages existent déjà : rien de modifié (ajoutez --overwrite pour les remplacer).'
    if (doc) await ctx.db.replace(doc._id, { userId: owner._id, ...args.settings })
    else await ctx.db.insert('settings', { userId: owner._id, ...args.settings })
    return 'Réglages installés.'
  },
})
