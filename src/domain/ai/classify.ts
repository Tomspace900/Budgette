import { KIND_LABEL } from '../accounts'
import {
  type CategoryNature,
  FALLBACK,
  goalsOf,
  incomesOf,
  merchantKey,
  natureOf,
  plannedPoste,
  POSTE_NATURE,
  resolveCategory,
  type Rule,
  ruleCondition,
  ruleMatches,
  type Settings,
} from '../settings'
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
  reason: string
}

/** Condition d'une règle proposée : celles d'une règle créée à la main sur le libellé. */
export type ProposedCondition = Pick<Rule, 'contains' | 'merchant' | 'amount'>

/** Règle proposée par Gemini, telle qu'il l'a rendue. */
export interface RuleSuggestion {
  condition: ProposedCondition
  /** Catégorie de la règle, ou null pour la nouvelle catégorie `newCategory`. */
  categoryId: string | null
  newCategory?: string
  plannedId?: string
  reason: string
}

/** Règle proposée retenue après vérification (`vetRules`). */
export interface RuleProposal extends RuleSuggestion {
  id: string
  /** Opérations de la revue qu'elle classe. */
  transactionIds: string[]
  /** Opérations à classer hors de la revue qu'elle classerait aussi. */
  others: number
}

/** Opération classée à la main, montrée à Gemini en exemple. */
export interface ManualExample {
  label: string
  amount: number
  categoryId: string
}

interface RawOperation {
  ref?: string
  category?: string
  line?: string
  newCategory?: string
  reason?: string
}

interface RawRule {
  libelle?: string
  mode?: string
  montant?: number
  category?: string
  line?: string
  newCategory?: string
  reason?: string
}

const ANSWER = {
  category: { type: 'STRING' },
  line: { type: 'STRING' },
  newCategory: { type: 'STRING' },
  reason: { type: 'STRING' },
}

export const CLASSIFY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    operations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { ref: { type: 'STRING' }, ...ANSWER },
        required: ['ref', 'category', 'line', 'reason'],
      },
    },
    regles: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          libelle: { type: 'STRING' },
          mode: { type: 'STRING', enum: ['contient', 'exact'] },
          montant: { type: 'NUMBER' },
          ...ANSWER,
        },
        required: ['libelle', 'mode', 'category', 'line', 'reason'],
      },
    },
  },
  required: ['operations', 'regles'],
}

const NONE = 'none'
const NEW = 'new'

/** Un texte « contient » plus court attraperait n'importe quoi. */
const MIN_CONTAINS = 3

/** Consigne du modèle ; la création de catégories n'est proposée que si l'utilisateur l'autorise. */
export function classifySystem(allowNew: boolean): string {
  return `Tu classes une à une les opérations bancaires françaises d'un particulier dans les catégories de son budget, et tu proposes les règles qui classeront les suivantes.

Opérations : pour chacune, renvoie son "ref" et dans "category" l'identifiant exact d'une des catégories fournies.
Indices, du plus sûr au moins sûr : les règles et les choix manuels de l'utilisateur (suis sa logique pour les opérations du même genre), le libellé et le libellé brut, la catégorie que la banque donne ("banque", fiable sur le type de commerce mais avec sa propre nomenclature), le code marchand ("mcc", déclaré par le commerçant, parfois trompeur), le type d'opération, le montant et la date.
Juge chaque opération pour elle-même : deux achats chez un même marchand peuvent relever de catégories différentes (une place de marché, PayPal, un virement à un particulier).
Une catégorie marquée (revenu) reçoit de l'argent qui n'est pas un remboursement : salaire, cadeau reçu, vente, prime. Un remboursement (achat retourné, part d'un repas, sécurité sociale) va dans la catégorie de la dépense remboursée. Une catégorie marquée (épargne, placement) reçoit l'argent mis de côté ou investi : achat de titres, plan d'investissement.
Les catégories existantes couvrent presque tous les cas : choisis toujours la plus proche, même imparfaite, plutôt que d'en inventer une.
${
  allowNew
    ? `Créer une catégorie est une exception rare. Ne le fais que si au moins deux commerces différents relèvent clairement d'un même usage qu'aucune catégorie existante ne couvre, même approximativement : renvoie alors "${NEW}" et un nom court et générique en français dans "newCategory", identique pour toutes ces opérations. Jamais une catégorie par commerce, jamais un synonyme d'une catégorie existante. Dans le doute, n'en crée pas.`
    : 'Ne propose jamais de nouvelle catégorie.'
}
Si aucune catégorie ne convient ou si rien ne permet de reconnaître l'opération, renvoie "${NONE}". Ne devine pas.
Ligne du budget ("line") : l'identifiant d'une des lignes fournies quand l'opération en relève clairement et qu'elle est de même nature que sa catégorie (une dépense à une dépense prévue, un revenu à un revenu prévu, de l'épargne à un objectif d'épargne) ; sinon "${NONE}". Une dépense ordinaire du quotidien n'a pas de ligne.

Règles ("regles") : propose une règle quand un libellé désigne un commerce ou un organisme dont toutes les opérations iront, aujourd'hui comme demain, dans la même catégorie (« SNCF » en transports, « NETFLIX » en abonnements). Une seule opération suffit si le commerce est sans ambiguïté.
- "libelle" et "mode" : "contient" pour un texte cherché dans le libellé ou le libellé brut (la partie stable, sans date, numéro, référence ni ville, assez précise pour ne rien attraper d'autre) ; "exact" pour le libellé tel qu'il est écrit.
- "montant" en euros, négatif pour un débit, seulement pour distinguer deux virements au même libellé (un loyer, un remboursement de prêt).
- "category" et "line" comme pour les opérations, identiques à celles des opérations qu'elle classe.
- Pas de règle pour un commerce dont les achats varient (place de marché, moyen de paiement, terminal de paiement générique), un virement à un particulier ou un libellé illisible. Jamais deux règles qui se recoupent.

"reason" : une phrase précise en français. Pour une opération, nomme le commerce tel que tu le reconnais et ce qu'il vend (« Arkose : salle d'escalade », « SumUp : terminal de paiement d'un petit commerce, ici un café ») ; si tu réponds "${NONE}", dis ce qui empêche de trancher (« libellé tronqué », « virement à un particulier, motif inconnu »). Pour une règle, dis ce que le libellé désigne.`
}

/**
 * Opérations à soumettre à Gemini : celles qu'aucune règle ni aucun choix ne classe, restées en
 * repli. Une opération validée reçoit une règle ou un choix manuel et ne revient pas ici.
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

/** Lignes du budget auxquelles une opération peut être rattachée. */
function lines(settings: Settings) {
  return [
    ...settings.planned.map((p) => ({ id: p.id, name: p.name, hint: 'dépense prévue' })),
    ...incomesOf(settings).map((i) => ({ id: i.id, name: i.name, hint: 'revenu prévu' })),
    ...goalsOf(settings).map((g) => ({ id: g.id, name: g.name, hint: "objectif d'épargne" })),
  ]
}

/** Règles et choix manuels montrés en exemple, les plus récents d'abord. */
const RULE_EXAMPLES = 150
const MANUAL_EXAMPLES = 80

/**
 * Opérations classées à la main, les plus récentes d'abord, un exemple par libellé et catégorie :
 * Gemini y apprend comment l'utilisateur range ce qu'aucune règle ne couvre.
 */
export function manualExamples(transactions: Transaction[], settings: Settings): ManualExample[] {
  const categories = new Set(choosable(settings).map((c) => c.id))
  const seen = new Set<string>()
  const examples: ManualExample[] = []
  for (const t of [...transactions].sort((a, b) => b.date.localeCompare(a.date))) {
    const categoryId = settings.assignments[t.id]
    if (!categoryId || !categories.has(categoryId)) continue
    const key = `${merchantKey(t.label)}|${categoryId}`
    if (seen.has(key)) continue
    seen.add(key)
    examples.push({ label: t.label, amount: t.amount, categoryId })
    if (examples.length === MANUAL_EXAMPLES) break
  }
  return examples
}

/** Le modèle ne voit que des références courtes, jamais les identifiants internes des opérations. */
export function buildClassifyPrompt(candidates: Transaction[], settings: Settings, manual: ManualExample[] = []): string {
  const categories = new Set(choosable(settings).map((c) => c.id))
  const rows = candidates.map((t, i) => {
    const bank = [t.bankParentCategory, t.bankCategory].filter(Boolean).join(' > ')
    return {
      ref: `o${i}`,
      libelle: t.label,
      ...(t.rawLabel !== t.label ? { brut: t.rawLabel } : {}),
      type: KIND_LABEL[t.kind],
      montant: t.amount / 100,
      date: t.date,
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
  const budgetLines = lines(settings)
  return [
    `Catégories : ${choosable(settings)
      .map((c) => `${c.id} = ${c.name}${NATURE_HINT[natureOf(c.id, settings)] ?? ''}`)
      .join(' ; ')}`,
    ...(budgetLines.length ? [`Lignes du budget : ${budgetLines.map((l) => `${l.id} = ${l.name} (${l.hint})`).join(' ; ')}`] : []),
    ...(rules.length ? [`Règles de l'utilisateur : ${rules.join(' ; ')}`] : []),
    ...(manual.length
      ? [`Opérations classées à la main : ${manual.map((m) => `${m.label} (${m.amount / 100} €) → ${m.categoryId}`).join(' ; ')}`]
      : []),
    'Opérations à classer :',
    JSON.stringify(rows),
  ].join('\n')
}

/** Catégorie lue dans une réponse : existante, nouvelle (si autorisée) ou rien. */
type Target = { categoryId: string; newCategory?: undefined } | { categoryId: null; newCategory: string }

function readTarget(item: { category?: string; newCategory?: string }, settings: Settings, allowNew: boolean): Target | undefined {
  if (item.category === NEW) {
    const name = String(item.newCategory ?? '').trim().slice(0, 40)
    if (!allowNew || !name) return undefined
    // Un nom déjà pris n'est pas une nouvelle catégorie.
    const existing = choosable(settings).find((c) => c.name.toLowerCase() === name.toLowerCase())
    return existing ? { categoryId: existing.id } : { categoryId: null, newCategory: name }
  }
  return choosable(settings).some((c) => c.id === item.category) ? { categoryId: item.category! } : undefined
}

/** Ligne du budget lue dans une réponse, gardée seulement si elle est de la nature de la catégorie. */
function readLine(line: string | undefined, target: Target, settings: Settings): string | undefined {
  const poste = plannedPoste(line, settings)
  // Une catégorie créée est une dépense.
  const nature = target.categoryId === null ? 'expense' : natureOf(target.categoryId, settings)
  return poste && POSTE_NATURE[poste.kind] === nature ? poste.id : undefined
}

/** Condition d'une règle lue dans une réponse ; `undefined` si elle ne désigne rien de sûr. */
function readCondition(item: RawRule): ProposedCondition | undefined {
  const text = String(item.libelle ?? '').replace(/\s+/g, ' ').trim()
  const montant = Number(item.montant)
  const amount = Number.isFinite(montant) && montant !== 0 ? Math.round(montant * 100) : undefined
  const withAmount = amount !== undefined ? { amount } : {}
  if (item.mode === 'exact' && text) return { merchant: text, ...withAmount }
  if (item.mode === 'contient' && text.length >= MIN_CONTAINS) return { contains: text, ...withAmount }
  return undefined
}

/**
 * Lit la réponse de Gemini : un avis par opération envoyée, dans le même ordre, et les règles
 * proposées lisibles. Un avis inexploitable (référence inconnue, catégorie inexistante, création
 * non autorisée) laisse l'opération dans sa catégorie actuelle ; une règle inexploitable est
 * écartée.
 */
export function parseClassification(
  raw: unknown,
  candidates: Transaction[],
  settings: Settings,
  allowNew: boolean,
): { suggestions: Suggestion[]; rules: RuleSuggestion[] } {
  const body = (raw && typeof raw === 'object' ? raw : {}) as { operations?: unknown; regles?: unknown }
  const answers = new Map<number, RawOperation>()
  for (const item of Array.isArray(body.operations) ? (body.operations as RawOperation[]) : []) {
    const index = /^o(\d+)$/.exec(item?.ref ?? '')?.[1]
    // La première réponse pour une référence fait foi.
    if (index !== undefined && !answers.has(Number(index))) answers.set(Number(index), item)
  }

  const suggestions = candidates.map((t, i): Suggestion => {
    const current = resolveCategory(t, settings).categoryId
    const item = answers.get(i)
    if (!item) return { transactionId: t.id, categoryId: current, reason: "Gemini n'a pas répondu pour cette opération." }
    const reason = String(item.reason ?? '').trim()
    const target = readTarget(item, settings, allowNew)
    if (!target) return { transactionId: t.id, categoryId: current, reason }
    const plannedId = readLine(item.line, target, settings)
    return { transactionId: t.id, ...target, ...(plannedId ? { plannedId } : {}), reason }
  })

  const rules = (Array.isArray(body.regles) ? (body.regles as RawRule[]) : []).flatMap((item): RuleSuggestion[] => {
    const condition = item && readCondition(item)
    const target = condition && readTarget(item, settings, allowNew)
    if (!condition || !target) return []
    const plannedId = readLine(item.line, target, settings)
    return [{ condition, ...target, ...(plannedId ? { plannedId } : {}), reason: String(item.reason ?? '').trim() }]
  })
  return { suggestions, rules }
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
      : { transactionId: s.transactionId, categoryId: fallbackOf(s.transactionId), reason: s.reason },
  )
}

/** Catégorie provisoire d'une règle qui classe dans une catégorie pas encore créée. */
const PROPOSED = '__proposed'

const sameTarget = (s: Suggestion, r: RuleSuggestion) =>
  r.categoryId === null
    ? s.categoryId === null && s.newCategory?.toLowerCase() === r.newCategory?.toLowerCase()
    : s.categoryId === r.categoryId

/**
 * Vérifie les règles proposées sur tout l'historique, sans rien enregistrer. Une règle est gardée
 * si elle classe au moins une opération de la revue, toutes comme Gemini les a classées une à
 * une, sans en disputer une à une règle gardée avant elle, et si elle ne change le classement
 * d'aucune opération déjà rangée (par une règle ; un choix manuel passe de toute façon avant).
 * Les opérations encore à classer ailleurs qu'elle attrape font sa portée.
 */
export function vetRules(
  rules: RuleSuggestion[],
  suggestions: Suggestion[],
  transactions: Transaction[],
  settings: Settings,
): RuleProposal[] {
  const reviewed = new Map(suggestions.map((s) => [s.transactionId, s]))
  const claimed = new Set<string>()
  const kept: RuleProposal[] = []
  rules.forEach((r, i) => {
    const base: Settings =
      r.categoryId === null
        ? { ...settings, categories: [...settings.categories, { id: PROPOSED, name: r.newCategory ?? '', nature: 'expense' }] }
        : settings
    const rule: Rule = { id: PROPOSED, ...r.condition, categoryId: r.categoryId ?? PROPOSED, ...(r.plannedId ? { plannedId: r.plannedId } : {}) }
    const withRule: Settings = { ...base, rules: [rule, ...base.rules] }
    const transactionIds: string[] = []
    let others = 0
    for (const t of transactions) {
      if (!ruleMatches(t, rule)) continue
      const s = reviewed.get(t.id)
      if (s) {
        if (claimed.has(t.id) || !sameTarget(s, r)) return
        transactionIds.push(t.id)
        continue
      }
      const before = resolveCategory(t, base)
      const after = resolveCategory(t, withRule)
      if (after.categoryId === before.categoryId && after.plannedId === before.plannedId) continue
      if (before.source !== 'default') return
      others += 1
    }
    if (transactionIds.length === 0) return
    for (const id of transactionIds) claimed.add(id)
    kept.push({ ...r, id: `r${i}`, transactionIds, others })
  })
  return kept
}
