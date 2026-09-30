import { FALLBACK, isClassifiable, resolveCategory, type Settings } from '../settings'
import type { Transaction } from '../types'

/**
 * Avis de Gemini sur une opération analysée. Il y en a un par opération envoyée, y compris
 * quand il ne propose rien de mieux que la catégorie en place.
 */
export interface Suggestion {
  transactionId: string
  /** Catégorie proposée (celle en place s'il n'a rien trouvé), ou null s'il propose d'en créer une. */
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
"reason" : une phrase précise en français. Nomme le marchand tel que tu le reconnais et ce qu'il vend (« Arkose : salle d'escalade », « SumUp : terminal de paiement d'un petit commerce, ici un café »). Si tu réponds "${NONE}", dis ce qui empêche de trancher (« libellé tronqué », « virement à un particulier, motif inconnu »).`
}

/**
 * Opérations du mois que ni une règle ni un choix manuel n'ont classées.
 * `skipIds` : opérations déjà analysées.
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

/**
 * Lit la réponse de Gemini et rend un avis par opération envoyée, dans le même ordre.
 * Une réponse inexploitable (référence inconnue, catégorie inexistante, création non autorisée)
 * laisse l'opération dans sa catégorie actuelle.
 */
export function parseClassification(
  raw: unknown,
  candidates: Transaction[],
  settings: Settings,
  allowNew: boolean,
): Suggestion[] {
  const answers = new Map<number, RawItem>()
  for (const item of Array.isArray(raw) ? (raw as RawItem[]) : []) {
    const index = /^t(\d+)$/.exec(item?.ref ?? '')?.[1]
    // La première réponse pour une référence fait foi.
    if (index !== undefined && !answers.has(Number(index))) answers.set(Number(index), item)
  }

  return candidates.filter(isClassifiable).map((t): Suggestion => {
    const current = resolveCategory(t, settings)!.categoryId
    const item = answers.get(candidates.indexOf(t))
    const kept = (reason: string): Suggestion => ({ transactionId: t.id, categoryId: current, reason })
    if (!item) return kept("Gemini n'a pas répondu pour cette opération.")
    const reason = String(item.reason ?? '').trim()

    if (item.category === NEW) {
      const name = String(item.newCategory ?? '').trim().slice(0, 40)
      if (!allowNew || !name) return kept(reason)
      // Un nom déjà pris n'est pas une nouvelle catégorie.
      const existing = settings.categories.find((c) => c.name.toLowerCase() === name.toLowerCase())
      return existing
        ? { transactionId: t.id, categoryId: existing.id, reason }
        : { transactionId: t.id, categoryId: null, newCategory: name, reason }
    }
    const known = settings.categories.some((c) => c.id === item.category)
    return known ? { transactionId: t.id, categoryId: item.category, reason } : kept(reason)
  })
}

/** Une nouvelle catégorie ne vaut la peine que si elle regroupe au moins deux opérations ; sinon l'opération reste en « Divers ». */
export function dropRareNewCategories(suggestions: Suggestion[]): Suggestion[] {
  const key = (s: Suggestion) => s.newCategory?.toLowerCase() ?? ''
  const counts = new Map<string, number>()
  for (const s of suggestions) {
    if (s.categoryId === null) counts.set(key(s), (counts.get(key(s)) ?? 0) + 1)
  }
  return suggestions.map((s) =>
    s.categoryId !== null || counts.get(key(s))! >= 2
      ? s
      : { transactionId: s.transactionId, categoryId: FALLBACK, reason: s.reason },
  )
}
