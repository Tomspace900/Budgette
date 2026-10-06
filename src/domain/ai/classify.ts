import { KIND_LABEL } from '../accounts'
import { type CategoryNature, FALLBACK, merchantKey, natureOf, resolveCategory, type Settings } from '../settings'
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
  return `Tu classes les marchands des opérations bancaires françaises d'un particulier dans les catégories de son budget.
Chaque ligne regroupe toutes les opérations d'un même marchand sur un mois : renvoie son "ref" et dans "category" l'identifiant exact d'une des catégories fournies, qui vaudra pour toutes ses opérations.
Indices, du plus sûr au moins sûr : les marchands déjà classés par l'utilisateur (suis sa logique pour les marchands du même genre), le nom du marchand et ses libellés bruts, la catégorie que la banque lui donne ("banque", fiable sur le type de commerce mais avec sa propre nomenclature), le code marchand ("mcc", déclaré par le commerçant, parfois trompeur), le type d'opération et les montants.
Une catégorie marquée (revenu) reçoit de l'argent qui n'est pas un remboursement : salaire, cadeau reçu, vente, prime. Un remboursement (achat retourné, part d'un repas, sécurité sociale) va dans la catégorie de la dépense remboursée. Une catégorie marquée (épargne, placement) reçoit l'argent mis de côté ou investi : achat de titres, plan d'investissement.
Les catégories existantes couvrent presque tous les cas : choisis toujours la plus proche, même imparfaite, plutôt que d'en inventer une.
${
  allowNew
    ? `Créer une catégorie est une exception rare. Ne le fais que si au moins deux marchands de la liste relèvent clairement d'un même usage qu'aucune catégorie existante ne couvre, même approximativement : renvoie alors "${NEW}" et un nom court et générique en français dans "newCategory", identique pour tous ces marchands. Jamais une catégorie par marchand, jamais un synonyme d'une catégorie existante. Dans le doute, n'en crée pas.`
    : 'Ne propose jamais de nouvelle catégorie.'
}
Si aucune catégorie ne convient ou si rien ne permet de reconnaître le marchand, renvoie "${NONE}". Ne devine pas.
"reason" : une phrase précise en français. Nomme le marchand tel que tu le reconnais et ce qu'il vend (« Arkose : salle d'escalade », « SumUp : terminal de paiement d'un petit commerce, ici un café »). Si tu réponds "${NONE}", dis ce qui empêche de trancher (« libellé tronqué », « virement à un particulier, motif inconnu »).`
}

/**
 * Opérations à soumettre à Gemini : celles qu'aucune règle ni aucun choix ne classe, restées en
 * « Divers ». Un classement validé est mémorisé par marchand : ses opérations suivantes ne
 * reviennent pas ici.
 */
export function classificationCandidates(
  transactions: Transaction[],
  /** Sans mois, sur tout l'historique. */
  month: string | undefined,
  settings: Settings,
): Transaction[] {
  return transactions.filter(
    (t) => (month === undefined || t.budgetMonth === month) && resolveCategory(t, settings).source === 'default',
  )
}

/**
 * Opérations regroupées par marchand, dans l'ordre de leur première apparition : Gemini juge un
 * marchand une fois pour toutes ses opérations, comme la mémoire des marchands qui suivra.
 */
export function merchantGroups(candidates: Transaction[]): Transaction[][] {
  const groups = new Map<string, Transaction[]>()
  for (const t of candidates) {
    const key = merchantKey(t.label)
    groups.set(key, [...(groups.get(key) ?? []), t])
  }
  return [...groups.values()]
}

/**
 * Catégories que Gemini peut proposer : dépenses, revenus et épargne (un ordre de bourse). Les
 * virements internes se reconnaissent d'eux-mêmes.
 */
const choosable = (settings: Settings) =>
  settings.categories.filter((c) => ['expense', 'income', 'savings'].includes(natureOf(c.id, settings)))

const NATURE_HINT: Partial<Record<CategoryNature, string>> = { income: ' (revenu)', savings: ' (épargne, placement)' }

/** Marchands classés par l'utilisateur montrés en exemple, les plus récents d'abord. */
const EXAMPLES = 150

const distinct = (values: (string | undefined)[]) => [...new Set(values.filter((v): v is string => !!v))]

/** Le modèle ne voit que des références courtes, jamais les identifiants internes. */
export function buildClassifyPrompt(candidates: Transaction[], settings: Settings): string {
  const categories = new Set(choosable(settings).map((c) => c.id))
  const rows = merchantGroups(candidates).map((group, i) => {
    const [first] = group
    const bank = distinct(group.map((t) => [t.bankParentCategory, t.bankCategory].filter(Boolean).join(' > ')))
    const notes = distinct(group.map((t) => (t.note && t.note !== t.label ? t.note : undefined)))
    return {
      ref: `m${i}`,
      marchand: first.label,
      libelles: distinct(group.map((t) => t.rawLabel)).slice(0, 3),
      type: distinct(group.map((t) => KIND_LABEL[t.kind])).join(', '),
      montants: group.slice(0, 6).map((t) => t.amount / 100),
      ...(group.length > 6 ? { nombre: group.length } : {}),
      ...(bank.length ? { banque: bank.slice(0, 2).join(' ; ') } : {}),
      ...(first.mcc ? { mcc: first.mcc } : {}),
      ...(notes.length ? { description: notes[0] } : {}),
    }
  })
  // La mémoire des marchands validés apprend au modèle comment l'utilisateur range ses dépenses.
  const examples = settings.rules
    .filter((r) => r.merchant !== undefined && categories.has(r.categoryId))
    .slice(0, EXAMPLES)
    .map((r) => `${r.merchant} → ${r.categoryId}`)
  return [
    `Catégories : ${choosable(settings)
      .map((c) => `${c.id} = ${c.name}${NATURE_HINT[natureOf(c.id, settings)] ?? ''}`)
      .join(' ; ')}`,
    ...(examples.length ? [`Marchands déjà classés par l'utilisateur : ${examples.join(' ; ')}`] : []),
    'Marchands à classer :',
    JSON.stringify(rows),
  ].join('\n')
}

/**
 * Lit la réponse de Gemini et rend un avis par opération envoyée, dans le même ordre : celui
 * d'un marchand vaut pour toutes ses opérations.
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
    const index = /^m(\d+)$/.exec(item?.ref ?? '')?.[1]
    // La première réponse pour une référence fait foi.
    if (index !== undefined && !answers.has(Number(index))) answers.set(Number(index), item)
  }

  const groupOf = new Map(merchantGroups(candidates).flatMap((group, i) => group.map((t) => [t, i] as const)))
  return candidates.map((t): Suggestion => {
    const current = resolveCategory(t, settings).categoryId
    const item = answers.get(groupOf.get(t)!)
    const kept = (reason: string): Suggestion => ({ transactionId: t.id, categoryId: current, reason })
    if (!item) return kept("Gemini n'a pas répondu pour cette opération.")
    const reason = String(item.reason ?? '').trim()

    if (item.category === NEW) {
      const name = String(item.newCategory ?? '').trim().slice(0, 40)
      if (!allowNew || !name) return kept(reason)
      // Un nom déjà pris n'est pas une nouvelle catégorie.
      const existing = choosable(settings).find((c) => c.name.toLowerCase() === name.toLowerCase())
      return existing
        ? { transactionId: t.id, categoryId: existing.id, reason }
        : { transactionId: t.id, categoryId: null, newCategory: name, reason }
    }
    const known = choosable(settings).some((c) => c.id === item.category)
    return known ? { transactionId: t.id, categoryId: item.category, reason } : kept(reason)
  })
}

/**
 * Une nouvelle catégorie ne vaut la peine que si elle regroupe au moins deux marchands ; sinon ses
 * opérations restent en « Divers ».
 */
export function dropRareNewCategories(
  suggestions: Suggestion[],
  /** Marchand d'une opération ; à défaut, chaque opération compte pour un marchand. */
  merchantOf: (transactionId: string) => string = (id) => id,
  /** Catégorie où reste une opération sans nouvelle catégorie ; à défaut, « Divers ». */
  fallbackOf: (transactionId: string) => string = () => FALLBACK,
): Suggestion[] {
  const key = (s: Suggestion) => s.newCategory?.toLowerCase() ?? ''
  const merchants = new Map<string, Set<string>>()
  for (const s of suggestions) {
    if (s.categoryId === null) merchants.set(key(s), (merchants.get(key(s)) ?? new Set()).add(merchantOf(s.transactionId)))
  }
  return suggestions.map((s) =>
    s.categoryId !== null || merchants.get(key(s))!.size >= 2
      ? s
      : { transactionId: s.transactionId, categoryId: fallbackOf(s.transactionId), reason: s.reason },
  )
}
