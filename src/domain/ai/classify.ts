import { isClassifiable, resolveCategory, type Settings } from '../settings'
import type { Transaction } from '../types'

export interface Suggestion {
  transactionId: string
  /** Catégorie existante proposée, ou null si l'IA propose d'en créer une. */
  categoryId: string | null
  /** Nom de catégorie à créer quand aucune ne convient. */
  newCategory?: string
  reason: string
}

interface RawItem {
  ref: string
  category: string
  newCategory?: string
  reason?: string
}

export const CLASSIFY_SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      ref: { type: 'STRING' },
      category: { type: 'STRING' },
      newCategory: { type: 'STRING' },
      reason: { type: 'STRING' },
    },
    required: ['ref', 'category', 'reason'],
  },
}

const NONE = 'none'
const NEW = 'new'

/** Consigne du modèle ; la création de catégories n'est proposée que si l'utilisateur l'autorise. */
export function classifySystem(allowNew: boolean): string {
  return `Tu classes des opérations bancaires françaises dans les catégories d'un budget personnel.
Pour chaque opération, renvoie son "ref" et dans "category" l'identifiant exact d'une des catégories fournies.
Les catégories existantes couvrent presque tous les cas : choisis toujours la plus proche, même imparfaite, plutôt que d'en inventer une.
${
  allowNew
    ? `Créer une catégorie est une exception rare. Ne le fais que si au moins deux opérations de la liste relèvent clairement d'un même usage qu'aucune catégorie existante ne couvre, même approximativement : renvoie alors "${NEW}" et un nom court et générique en français dans "newCategory", identique pour toutes ces opérations. Jamais une catégorie par marchand, jamais un synonyme d'une catégorie existante. Dans le doute, n'en crée pas.`
    : 'Ne propose jamais de nouvelle catégorie.'
}
Si aucune catégorie ne convient ou si tu ne reconnais pas le marchand, renvoie "${NONE}". Ne devine pas.
"reason" : une phrase courte en français qui identifie le marchand.`
}

/**
 * Opérations du mois que ni une règle ni un choix manuel n'ont classées.
 * `skipIds` : exceptionnelles et opérations déjà analysées.
 */
export function classificationCandidates(
  transactions: Transaction[],
  month: string,
  settings: Settings,
  skipIds: ReadonlySet<string>,
): Transaction[] {
  return transactions.filter(
    (t) =>
      t.budgetMonth === month &&
      !skipIds.has(t.id) &&
      resolveCategory(t, settings)?.source === 'default',
  )
}

/** Le modèle ne voit que des références courtes, jamais les identifiants internes. */
export function buildClassifyPrompt(candidates: Transaction[], settings: Settings): string {
  const rows = candidates.map((t, i) => ({
    ref: `t${i}`,
    compte: t.account === 'tr' ? 'carte' : 'courant',
    date: t.date,
    libelle: t.rawLabel,
    marchand: t.label,
    montant: t.amount / 100,
    ...(t.mcc ? { mcc: t.mcc } : {}),
  }))
  return [
    `Catégories : ${settings.categories.map((c) => `${c.id} = ${c.name}`).join(' ; ')}`,
    'Opérations :',
    JSON.stringify(rows),
  ].join('\n')
}

/** Ne garde que les réponses exploitables : référence connue, catégorie existante et différente de l'actuelle. */
export function parseClassification(
  raw: unknown,
  candidates: Transaction[],
  settings: Settings,
  allowNew: boolean,
): Suggestion[] {
  if (!Array.isArray(raw)) return []
  const suggestions: Suggestion[] = []
  const seen = new Set<string>()
  for (const item of raw as RawItem[]) {
    const index = /^t(\d+)$/.exec(item?.ref ?? '')?.[1]
    const t = index === undefined ? undefined : candidates[Number(index)]
    if (!t || seen.has(t.id) || !isClassifiable(t)) continue
    const current = resolveCategory(t, settings)!.categoryId
    const reason = String(item.reason ?? '').trim()

    let categoryId: string | null = item.category
    let newCategory: string | undefined
    if (item.category === NEW) {
      if (!allowNew) continue
      const name = String(item.newCategory ?? '').trim().slice(0, 40)
      if (!name) continue
      // Un nom déjà pris n'est pas une nouvelle catégorie.
      const existing = settings.categories.find((c) => c.name.toLowerCase() === name.toLowerCase())
      categoryId = existing?.id ?? null
      newCategory = existing ? undefined : name
    } else if (!settings.categories.some((c) => c.id === item.category)) {
      continue
    }
    // Proposer la catégorie déjà en place n'apporte rien.
    if (categoryId === current) continue
    seen.add(t.id)
    suggestions.push({
      transactionId: t.id,
      categoryId,
      ...(newCategory ? { newCategory } : {}),
      reason,
    })
  }
  return suggestions
}

/** Une nouvelle catégorie ne vaut la peine que si elle regroupe au moins deux opérations. */
export function dropRareNewCategories(suggestions: Suggestion[]): Suggestion[] {
  const key = (s: Suggestion) => s.newCategory?.toLowerCase() ?? ''
  const counts = new Map<string, number>()
  for (const s of suggestions) {
    if (s.categoryId === null) counts.set(key(s), (counts.get(key(s)) ?? 0) + 1)
  }
  return suggestions.filter((s) => s.categoryId !== null || counts.get(key(s))! >= 2)
}
