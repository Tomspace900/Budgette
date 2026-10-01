import {
  type Category,
  FALLBACK,
  type PlannedExpense,
  type Rule,
  type StoredSettings,
  SYSTEM_CATEGORIES,
  type Targets,
} from './settings'

/**
 * Réglages au format précédent : les dépenses prévues (« postes ») étaient rangées dans une
 * catégorie, et une règle ou un classement manuel visait soit une catégorie, soit un poste.
 * Ce module convertit ce format ; il disparaîtra une fois la base convertie.
 */
interface LegacyLine {
  id: string
  name: string
  categoryId?: string
}
type LegacyRule = Omit<Rule, 'categoryId'> & { categoryId?: string; lineId?: string }
type LegacyTargets = Omit<Targets, 'planned'> & { planned?: Record<string, number>; lines?: Record<string, number> }

export type LegacySettings = Omit<StoredSettings, 'planned' | 'rules' | 'targetHistory'> & {
  planned?: PlannedExpense[]
  lines?: LegacyLine[]
  rules: LegacyRule[]
  targetHistory: { from: string; targets: LegacyTargets }[]
}

export function isLegacySettings(settings: LegacySettings): boolean {
  return settings.planned === undefined || settings.lines !== undefined
}

/** Met des réglages au format courant ; des réglages déjà convertis ressortent à l'identique. */
export function migrateSettings(settings: LegacySettings): StoredSettings {
  const { lines, planned, rules, targetHistory, categories, ...rest } = settings
  const categoryOf = categoryOfLine(settings)
  return {
    ...rest,
    categories: withSystemCategories(categories),
    planned: planned ?? (lines ?? []).map(({ id, name }) => ({ id, name })),
    rules: rules
      // Une règle qui visait un poste disparu ne classait plus rien.
      .filter((r) => r.categoryId !== undefined || lines?.some((l) => l.id === r.lineId))
      .map(({ lineId, categoryId, ...rule }) => ({
        ...rule,
        categoryId: categoryId ?? categoryOf(lineId),
        ...(lineId ? { plannedId: lineId } : {}),
      })),
    targetHistory: targetHistory.map(({ from, targets: { lines: lineTargets, planned: plannedTargets, ...targets } }) => ({
      from,
      targets: { ...targets, planned: plannedTargets ?? lineTargets ?? {} },
    })),
  }
}

/**
 * Convertit un classement manuel : s'il visait un poste, il devient la catégorie de ce poste
 * plus un rattachement à la dépense prévue du même nom.
 */
export function migrateAssignment(
  settings: LegacySettings,
  assignment: string | undefined,
): { assignment?: string; planned?: string } {
  if (!settings.lines?.some((l) => l.id === assignment)) return { assignment }
  return { assignment: categoryOfLine(settings)(assignment), planned: assignment }
}

/** Catégorie d'un ancien poste ; « Divers » si le poste ou sa catégorie n'existent plus. */
function categoryOfLine(settings: LegacySettings): (lineId: string | undefined) => string {
  return (lineId) => {
    const categoryId = settings.lines?.find((l) => l.id === lineId)?.categoryId
    return settings.categories.some((c) => c.id === categoryId) ? categoryId! : FALLBACK
  }
}

/** Ajoute les catégories système qui manquent, après les autres. */
function withSystemCategories(categories: Category[]): Category[] {
  const missing = SYSTEM_CATEGORIES.filter((s) => !categories.some((c) => c.id === s.id))
  return [...categories, ...missing]
}
