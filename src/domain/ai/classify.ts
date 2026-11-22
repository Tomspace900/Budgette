import { KIND_LABEL } from '../accounts'
import {
  type CategoryNature,
  FALLBACK,
  goalsIn,
  incomesIn,
  merchantKey,
  natureOf,
  plannedIn,
  plannedPoste,
  POSTE_NATURE,
  resolveCategory,
  ruleCondition,
  targetsFor,
  type Settings,
} from '../settings'
import { DESCRIPTION_MAX, LABEL_MAX } from '../labels'
import { matchMerchant } from '../merchants'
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
  /** Ligne du budget de même nature que la catégorie : dépense prévue, revenu prévu ou objectif. */
  plannedId?: string
  /** Libellé lisible proposé, seulement s'il diffère de celui du relevé. */
  label?: string
  /** Ce qu'est l'opération, en quelques mots. */
  description?: string
  /** Fiabilité du classement selon Gemini : 3 sûr, 2 probable, 1 incertain, 0 laissée en place. */
  confidence?: 0 | 1 | 2 | 3
  /** Place dans le budget d'une dépense, proposée par Gemini ou choisie pendant la revue : lissage en mois, ou exceptionnelle. */
  smoothing?: number
  exceptional?: boolean
  /** Ce qui empêche de trancher, quand Gemini laisse l'opération en place. */
  reason: string
}

/** Classements passés par libellé (`merchantKey`) : nombre d'opérations par catégorie. */
export type LabelHistory = Record<string, Record<string, number>>

interface RawItem {
  ref?: string
  category?: string
  line?: string
  newCategory?: string
  nom?: string
  description?: string
  confiance?: string
  prise_en_compte?: string
  mois_lissage?: number
  reason?: string
}

export const CLASSIFY_SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      ref: { type: 'STRING' },
      category: { type: 'STRING' },
      line: { type: 'STRING' },
      newCategory: { type: 'STRING' },
      nom: { type: 'STRING' },
      description: { type: 'STRING' },
      confiance: { type: 'STRING', enum: ['sûr', 'probable', 'incertain'] },
      prise_en_compte: { type: 'STRING', enum: ['mois', 'lissage', 'exceptionnelle'] },
      mois_lissage: { type: 'INTEGER' },
      reason: { type: 'STRING' },
    },
    required: ['ref', 'category', 'line', 'nom', 'description', 'confiance', 'prise_en_compte'],
  },
}

const NONE = 'none'
const NEW = 'new'

/** Niveaux de confiance que Gemini peut donner, du plus sûr au moins sûr. */
const CONFIDENCE: Record<string, 1 | 2 | 3 | undefined> = { sûr: 3, probable: 2, incertain: 1 }

/** Raison d'un avis pour une opération que Gemini a oubliée : elle lui est redemandée une fois. */
export const NO_ANSWER = "Gemini n'a pas répondu pour cette opération."

/** Consigne commune au classement et au nommage : libellé lisible (« nom ») et description. */
export const NAMING_RULES = `"nom" : le libellé du relevé, nettoyé : retire le bruit bancaire (CB, PRLV, VIR, préfixes d'intermédiaires, numéros, références, dates), sépare les mots collés, complète un mot tronqué évident, majuscules usuelles ; garde ses mots et n'ajoute pas de type devant. « CB LECLERC 12/09 » → « Leclerc », « SumUp *KMX REPUBLIQ » → « SumUp Kmx République », « PAYPAL *SPOTIFY » → « PayPal Spotify ».

"description" : uniquement quand "nom" ne suffit pas à savoir immédiatement ce que c'est. Laisse impérativement vide "" pour les grandes enseignes nationales/internationales connues de tous (Burger King, Leroy Merlin, Leclerc, Fnac, Décathlon, Spotify, Esso…) ET quand le nom contient déjà explicitement l'activité (« Boulangerie L'Épi », « Le Café de la Gare », « Cinéma Le Rex », « Pharmacie Centrale », « Sushi Shop »). Laisse aussi vide "" si category vaut "none".
En revanche, renseigne une description (2 à 4 mots) dans ces 2 cas, seulement si tu identifies formellement le lieu ou l'objet :
1. Commerce local, lieu indépendant, sigle ou raison sociale dont le nom ne dit pas l'activité (ex. « Chez Barnabé », « L'Alchimiste », « SARL Les Deux Frères », « KMX République ») : identifie ce lieu grâce à tes connaissances (aide-toi de la ville présente dans "brut") ; ne déduis jamais sa nature du seul MCC ou de la seule catégorie de la banque (« Bar à cocktails », « Restaurant brasserie », « Coffee shop », « Salle d'escalade », « Tabac presse », « Médecin généraliste »). Ne recopie jamais l'intitulé générique de la catégorie.
2. Organisme, banque, réseau de transport, administration ou service technique (ex. « Tisséo », « Crédit Mutuel », « Vinci », « AWS », « DGFIP », « Amundi ») : déduis du libellé brut et du montant l'objet précis de l'opération (« Abonnement transport mensuel », « Mensualité crédit », « Péage autoroute », « Serveur cloud », « Impôt sur le revenu », « Versement PEA »).
Dans le doute, laisse vide "" : une description manquante coûte bien moins qu'une fausse. Rien d'évident non plus : si un lecteur français comprend le nom seul, laisse vide.`

/** Consigne du modèle ; la création de catégories n'est proposée que si l'utilisateur l'autorise. */
export function classifySystem(allowNew: boolean): string {
  return `Tu classes une à une les opérations bancaires françaises d'un particulier dans les catégories de son budget.
Pour chaque opération, renvoie son "ref" et dans "category" l'identifiant exact d'une des catégories fournies.
Indices, du plus sûr au moins sûr : l'"historique" de l'opération (comment l'utilisateur a déjà classé les opérations au même libellé, nombre d'opérations par catégorie : suis-le, sauf si cette opération est clairement d'une autre nature), les règles de l'utilisateur (suis sa logique pour les opérations du même genre), le libellé et le libellé brut, la catégorie que la banque donne ("banque", fiable sur le type de commerce mais avec sa propre nomenclature), le code marchand ("mcc", déclaré par le commerçant, parfois trompeur), le type d'opération, le montant et la date.
Juge chaque opération pour elle-même : deux achats chez un même marchand peuvent relever de catégories différentes (une place de marché, PayPal, un virement à un particulier).
Une catégorie marquée (revenu) reçoit de l'argent qui n'est pas un remboursement : salaire, cadeau reçu, vente, prime. Un remboursement (achat retourné, part d'un repas, sécurité sociale) va dans la catégorie de la dépense remboursée. Une catégorie marquée (épargne, placement) reçoit l'argent mis de côté ou investi : achat de titres, plan d'investissement.
Les catégories existantes couvrent presque tous les cas : choisis toujours la plus proche, même imparfaite, plutôt que d'en inventer une.
${
  allowNew
    ? `Créer une catégorie est une exception rare. Ne le fais que si au moins deux commerces différents relèvent clairement d'un même usage qu'aucune catégorie existante ne couvre, même approximativement : renvoie alors "${NEW}" et un nom court et générique en français dans "newCategory", identique pour toutes ces opérations. Jamais une catégorie par commerce, jamais un synonyme d'une catégorie existante. Dans le doute, n'en crée pas.`
    : 'Ne propose jamais de nouvelle catégorie.'
}
Si aucune catégorie ne convient ou si rien ne permet de reconnaître l'opération, renvoie "${NONE}". Ne devine pas.
"line" : l'identifiant d'une des lignes du budget fournies quand l'opération en relève clairement et qu'elle est de même nature que sa catégorie (une dépense à une dépense prévue, un revenu à un revenu prévu, de l'épargne à un objectif d'épargne) ; sinon "${NONE}". Une dépense ordinaire du quotidien n'a pas de ligne.
${NAMING_RULES}
"prise_en_compte" : place de la dépense dans le budget. "mois" par défaut, pour presque toutes les opérations. "lissage", avec "mois_lissage" (2 à 60), pour une dépense ponctuelle et importante qui sert bien au-delà du mois (ordinateur, téléphone, électroménager, meuble, vélo : sa durée d'usage), ou un paiement annuel ou trimestriel qui n'est pas rattaché à une ligne du budget (assurance, abonnement annuel : 12 ou 3). "exceptionnelle" pour une dépense vraiment rare, hors du train de vie, qui ne doit pas peser sur le budget (caution, frais de déménagement, acompte immobilier, gros frais médicaux), ou pour son remboursement. Toujours "mois" pour un revenu, de l'épargne, ou dans le doute.
"confiance" : évalue la fiabilité du classement dans "category" :
- "sûr" : l'historique ou les règles de l'utilisateur l'indiquent clairement, OU tu reconnais formellement l'enseigne/le lieu et son activité est unique (Burger King, Leclerc, SNCF, Spotify, EDF).
- "probable" : l'enseigne est connue mais multi-catégories (Amazon, Fnac, Auchan), OU le commerce est inconnu mais son libellé contient un indice explicite confirmé par le MCC/la banque (ex. « Brasserie du Port », « Garage Martin »).
- "incertain" : le commerce ou le tiers est inconnu et son nom n'indique pas son activité (ex. « SARL Les Deux Frères », « SumUp Kmx », « Asso ASLC » sans historique) : tu as classé uniquement sur la foi du MCC ou de la catégorie bancaire. Toujours "incertain" si category vaut "none".

"reason" : uniquement si confiance vaut "incertain" (y compris quand category vaut "none"), sinon chaîne vide "". Explique en 2 à 5 mots d'où vient le doute ou pourquoi c'est inclassable (« Classé via MCC seul », « Commerce inconnu », « Terminal de paiement tiers », « Virement sans motif », « Libellé tronqué »).`
}

/**
 * Opérations à soumettre à Gemini : celles qu'aucune règle ni aucun choix ne classe, restées en
 * repli. Une opération validée reçoit un choix manuel et ne revient pas ici.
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

/** Opérations dans l'ordre où Gemini les lit : libellés voisins côte à côte, puis par date. */
export function classificationOrder(candidates: Transaction[]): Transaction[] {
  return [...candidates].sort((a, b) => merchantKey(a.label).localeCompare(merchantKey(b.label)) || a.date.localeCompare(b.date))
}

/**
 * Catégories que Gemini peut proposer : dépenses, revenus et épargne (un ordre de bourse). Les
 * virements internes se reconnaissent d'eux-mêmes.
 */
const choosable = (settings: Settings) =>
  settings.categories.filter((c) => ['expense', 'income', 'savings'].includes(natureOf(c.id, settings)))

const NATURE_HINT: Partial<Record<CategoryNature, string>> = { income: ' (revenu)', savings: ' (épargne, placement)' }

/** Lignes du budget d'un mois, auxquelles ses opérations peuvent être rattachées. */
function budgetLines(settings: Settings, month: string) {
  const targets = targetsFor(settings, month)
  return [
    ...plannedIn(settings, targets).map((p) => ({ id: p.id, name: p.name, hint: 'dépense prévue' })),
    ...incomesIn(settings, targets).map((i) => ({ id: i.id, name: i.name, hint: 'revenu prévu' })),
    ...goalsIn(settings, targets).map((g) => ({ id: g.id, name: g.name, hint: "objectif d'épargne" })),
  ]
}

/** Lignes des budgets des mois des opérations, chacune une fois. */
function candidateLines(candidates: Transaction[], settings: Settings) {
  const months = [...new Set(candidates.map((t) => t.budgetMonth))]
  const lines = months.flatMap((month) => budgetLines(settings, month))
  return lines.filter((line, i) => lines.findIndex((l) => l.id === line.id) === i)
}

/** Règles de l'utilisateur montrées en exemple. */
const RULE_EXAMPLES = 150

/**
 * Comment l'utilisateur a déjà classé les opérations aux libellés des candidates : par une règle
 * ou à la main, hors repli et virements internes. C'est la mémoire du classement, sans règle :
 * Gemini y retrouve d'un mois à l'autre la catégorie choisie pour un même libellé.
 */
export function labelHistory(transactions: Transaction[], candidates: Transaction[], settings: Settings): LabelHistory {
  const wanted = new Set(candidates.map((t) => merchantKey(t.label)))
  const categories = new Set(choosable(settings).map((c) => c.id))
  const history: LabelHistory = {}
  for (const t of transactions) {
    const key = merchantKey(t.label)
    if (!wanted.has(key)) continue
    const { categoryId, source } = resolveCategory(t, settings)
    if (source === 'default' || source === 'merchant' || !categories.has(categoryId)) continue
    const counts = (history[key] ??= {})
    counts[categoryId] = (counts[categoryId] ?? 0) + 1
  }
  return history
}

/** Le modèle ne voit que des références courtes, jamais les identifiants internes des opérations. */
export function buildClassifyPrompt(candidates: Transaction[], settings: Settings, history: LabelHistory = {}): string {
  const categories = new Set(choosable(settings).map((c) => c.id))
  const rows = candidates.map((t, i) => {
    const bank = [t.bankParentCategory, t.bankCategory].filter(Boolean).join(' > ')
    const past = Object.entries(history[merchantKey(t.label)] ?? {}).sort(([, a], [, b]) => b - a)
    return {
      ref: `o${i}`,
      libelle: t.label,
      ...(t.rawLabel !== t.label ? { brut: t.rawLabel } : {}),
      type: KIND_LABEL[t.kind],
      montant: t.amount / 100,
      date: t.date,
      ...(past.length ? { historique: past.map(([id, n]) => `${id} ×${n}`).join(', ') } : {}),
      ...(bank ? { banque: bank } : {}),
      ...(t.mcc ? { mcc: t.mcc } : {}),
      ...(t.note && t.note !== t.label ? { description: t.note } : {}),
    }
  })
  // Les règles sur le libellé disent à Gemini comment l'utilisateur range ses dépenses.
  const rules = settings.rules
    .filter((r) => (r.contains?.trim() || r.merchant !== undefined) && categories.has(r.categoryId))
    .slice(0, RULE_EXAMPLES)
    .map((r) => {
      const amount = r.amount !== undefined ? ` (${r.amount / 100} €)` : ''
      const line = plannedPoste(r.plannedId, settings) ? `, ligne ${r.plannedId}` : ''
      return `${ruleCondition(r)}${amount} → ${r.categoryId}${line}`
    })
  const lines = candidateLines(candidates, settings)
  return [
    `Catégories : ${choosable(settings)
      .map((c) => `${c.id} = ${c.name}${NATURE_HINT[natureOf(c.id, settings)] ?? ''}`)
      .join(' ; ')}`,
    ...(lines.length ? [`Lignes du budget : ${lines.map((l) => `${l.id} = ${l.name} (${l.hint})`).join(' ; ')}`] : []),
    ...(rules.length ? [`Règles de l'utilisateur : ${rules.join(' ; ')}`] : []),
    'Opérations à classer :',
    JSON.stringify(rows),
  ].join('\n')
}

/**
 * Libellé lisible et description lus dans une réponse de Gemini : un libellé identique à celui du
 * relevé ou au nom canonique de l'enseigne reconnue n'en est pas un, et ceux déjà posés sur
 * l'opération (à la main) ne sont pas remplacés.
 */
export function readNaming(item: { nom?: string; description?: string }, t: Transaction): { label?: string; description?: string } {
  const label = String(item.nom ?? '').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX)
  const description = String(item.description ?? '').replace(/\s+/g, ' ').trim().slice(0, DESCRIPTION_MAX)
  const canonical = matchMerchant(t)?.name
  return {
    ...(label && label !== t.label && label !== canonical && !t.customLabel ? { label } : {}),
    ...(description && !t.description ? { description } : {}),
  }
}

/**
 * Lit la réponse de Gemini et rend un avis par opération envoyée, dans le même ordre.
 * Une réponse inexploitable (référence inconnue, catégorie inexistante, création non autorisée)
 * laisse l'opération dans sa catégorie actuelle ; une ligne du budget d'une autre nature que la
 * catégorie est ignorée.
 */
export function parseClassification(
  raw: unknown,
  candidates: Transaction[],
  settings: Settings,
  allowNew: boolean,
): Suggestion[] {
  const answers = new Map<number, RawItem>()
  for (const item of Array.isArray(raw) ? (raw as RawItem[]) : []) {
    const index = /^o(\d+)$/.exec(item?.ref ?? '')?.[1]
    // La première réponse pour une référence fait foi.
    if (index !== undefined && !answers.has(Number(index))) answers.set(Number(index), item)
  }

  return candidates.map((t, i): Suggestion => {
    const current = resolveCategory(t, settings).categoryId
    const item = answers.get(i)
    if (!item) return { transactionId: t.id, categoryId: current, confidence: 0, reason: NO_ANSWER }
    const reason = String(item.reason ?? '').trim()
    // Le libellé et la description valent même quand la catégorie reste en place.
    const level = CONFIDENCE[item.confiance ?? '']
    // Une description sur un classement incertain est le plus souvent fausse : elle est écartée.
    const naming = readNaming(level === 1 ? { ...item, description: '' } : item, t)
    const confidence = level ? { confidence: level } : {}
    // Une opération laissée en place n'a pas été classée : confiance nulle.
    const { description: _unsure, ...nameOnly } = naming
    const kept = (reason: string): Suggestion => ({ transactionId: t.id, categoryId: current, ...nameOnly, confidence: 0, reason })

    let target: { categoryId: string } | { categoryId: null; newCategory: string }
    if (item.category === NEW) {
      const name = String(item.newCategory ?? '').trim().slice(0, 40)
      if (!allowNew || !name) return kept(reason)
      // Un nom déjà pris n'est pas une nouvelle catégorie.
      const existing = choosable(settings).find((c) => c.name.toLowerCase() === name.toLowerCase())
      target = existing ? { categoryId: existing.id } : { categoryId: null, newCategory: name }
    } else if (choosable(settings).some((c) => c.id === item.category)) {
      target = { categoryId: item.category! }
    } else {
      return kept(reason)
    }
    // Une catégorie créée est une dépense.
    const nature = target.categoryId === null ? 'expense' : natureOf(target.categoryId, settings)
    // Seulement une ligne du budget du mois de l'opération.
    const poste = budgetLines(settings, t.budgetMonth).some((l) => l.id === item.line) ? plannedPoste(item.line, settings) : undefined
    const plannedId = poste && POSTE_NATURE[poste.kind] === nature ? poste.id : undefined
    // La place dans le budget ne vaut que pour une dépense.
    const months = Math.round(Number(item.mois_lissage))
    const placement =
      nature !== 'expense'
        ? {}
        : item.prise_en_compte === 'exceptionnelle'
          ? { exceptional: true }
          : item.prise_en_compte === 'lissage' && months >= 2 && months <= 60
            ? { smoothing: months }
            : {}
    return { transactionId: t.id, ...target, ...(plannedId ? { plannedId } : {}), ...naming, ...confidence, ...placement, reason }
  })
}

/**
 * Une nouvelle catégorie ne vaut la peine que si elle regroupe au moins deux commerces ; sinon ses
 * opérations restent dans leur catégorie de repli.
 */
export function dropRareNewCategories(
  suggestions: Suggestion[],
  /** Commerce d'une opération ; à défaut, chaque opération compte pour un commerce. */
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
      : {
          transactionId: s.transactionId,
          categoryId: fallbackOf(s.transactionId),
          ...(s.label ? { label: s.label } : {}),
          ...(s.description ? { description: s.description } : {}),
          ...(s.confidence ? { confidence: s.confidence } : {}),
          ...(s.smoothing ? { smoothing: s.smoothing } : {}),
          ...(s.exceptional ? { exceptional: true } : {}),
          reason: s.reason,
        },
  )
}
