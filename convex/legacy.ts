import { isLegacySettings, type LegacySettings, migrateAssignment, migrateSettings } from '../src/domain/migrate'
import type { StoredSettings } from '../src/domain/settings'
import type { Doc, Id } from './_generated/dataModel'
import type { MutationCtx, QueryCtx } from './_generated/server'

/**
 * Passage au format où toute opération a une catégorie et où « dépense prévue » est un
 * rattachement à part. Les lectures convertissent à la volée ; `migrateStored` réécrit la base,
 * réglages et annotations d'un bloc. Ce fichier disparaîtra une fois la base convertie.
 */

export async function settingsDoc(ctx: QueryCtx, userId: Id<'users'>): Promise<Doc<'settings'> | null> {
  return await ctx.db
    .query('settings')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique()
}

function stored(doc: Doc<'settings'>): LegacySettings {
  const { _id, _creationTime, userId: _owner, ...rest } = doc
  return rest
}

/** Réglages au format courant. */
export function currentSettings(doc: Doc<'settings'>): StoredSettings {
  return migrateSettings(stored(doc))
}

/** Choix manuels d'une annotation au format courant. */
export function currentChoices(
  doc: Doc<'settings'> | null,
  annotation: Pick<Doc<'annotations'>, 'assignment' | 'planned'>,
): { assignment?: string; planned?: string } {
  if (!doc || !isLegacySettings(stored(doc))) return { assignment: annotation.assignment, planned: annotation.planned }
  const converted = migrateAssignment(stored(doc), annotation.assignment)
  return { assignment: converted.assignment, planned: annotation.planned ?? converted.planned }
}

/** Convertit en base les réglages et les annotations du propriétaire. Sans effet s'ils le sont déjà. */
export async function migrateStored(ctx: MutationCtx, userId: Id<'users'>): Promise<void> {
  const doc = await settingsDoc(ctx, userId)
  if (!doc || !isLegacySettings(stored(doc))) return
  const annotations = await ctx.db
    .query('annotations')
    .withIndex('by_user_txId', (q) => q.eq('userId', userId))
    .collect()
  for (const a of annotations) {
    const choices = currentChoices(doc, a)
    if (choices.assignment !== a.assignment || choices.planned !== a.planned) await ctx.db.patch(a._id, choices)
  }
  await ctx.db.replace(doc._id, { userId, ...currentSettings(doc) })
}
