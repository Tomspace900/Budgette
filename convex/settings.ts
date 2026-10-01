import { v } from 'convex/values'
import { migrateSettings } from '../src/domain/migrate'
import { internalMutation, mutation, query } from './_generated/server'
import { currentSettings, migrateStored, settingsDoc } from './legacy'
import { requireOwner } from './lib'
import { settingsFields, storedSettingsFields } from './schema'

const settings = v.object(settingsFields)

/** Réglages du budget, ou `null` tant que rien n'a été modifié (l'app utilise alors ses valeurs par défaut). */
export const get = query({
  args: {},
  returns: v.union(settings, v.null()),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const doc = await settingsDoc(ctx, userId)
    return doc && currentSettings(doc)
  },
})

/** Remplace l'ensemble des réglages : le document est petit et toujours envoyé entier. */
export const save = mutation({
  args: { settings },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireOwner(ctx)
    // Les annotations se lisent avec les réglages qu'elles accompagnent : on les convertit d'abord.
    await migrateStored(ctx, userId)
    const doc = await settingsDoc(ctx, userId)
    if (doc) await ctx.db.replace(doc._id, { userId, ...args.settings })
    else await ctx.db.insert('settings', { userId, ...args.settings })
    return null
  },
})

/** Convertit en base des réglages et annotations du format précédent ; appelée au chargement. */
export const migrate = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await migrateStored(ctx, await requireOwner(ctx))
    return null
  },
})

/**
 * Dépose des réglages pour le propriétaire depuis la ligne de commande (`pnpm seed`).
 * Sert à installer ses réglages personnels, gardés hors du dépôt, sur un déploiement neuf.
 * Un fichier au format précédent est converti.
 */
export const seed = internalMutation({
  args: { settings: v.object(storedSettingsFields), overwrite: v.optional(v.boolean()) },
  returns: v.string(),
  handler: async (ctx, args) => {
    const owner = await ctx.db.query('users').order('asc').first()
    if (!owner) return "Aucun compte : créez-le d'abord dans l'application."
    const doc = await settingsDoc(ctx, owner._id)
    if (doc && !args.overwrite) return 'Des réglages existent déjà : rien de modifié (ajoutez --overwrite pour les remplacer).'
    await migrateStored(ctx, owner._id)
    const converted = migrateSettings(args.settings)
    if (doc) await ctx.db.replace(doc._id, { userId: owner._id, ...converted })
    else await ctx.db.insert('settings', { userId: owner._id, ...converted })
    return 'Réglages installés.'
  },
})
