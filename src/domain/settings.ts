import type { Transaction } from './types'

/**
 * Catégorie d'une opération : le seul classement de l'app. Toute opération en a une, qu'elle soit
 * une dépense, un revenu, un placement ou un virement entre ses comptes.
 */
export interface Category {
  id: string
  name: string
  /** Catégorie dont l'application a besoin, non supprimable. */
  builtin?: boolean
  /** Icône et couleur choisies ; absentes, `categoryStyle` fournit celles par défaut. */
  icon?: string
  color?: string
}

/**
 * Nature d'une catégorie. Seules les dépenses comptent dans les totaux par catégorie ; les autres
 * natures sont celles des catégories système, déduites de l'opération elle-même.
 */
export type CategoryKind = 'expense' | 'income' | 'savings' | 'transfer'

/**
 * Dépense prévue sur le compte courant (loyer, abonnements…), avec une cible mensuelle. Ce n'est
 * pas un classement : une opération rattachée garde sa catégorie et porte en plus ce lien.
 */
export interface PlannedExpense {
  id: string
  name: string
}

/**
 * Toutes les conditions renseignées doivent être vraies. Une règle donne une catégorie et, au
 * besoin, rattache l'opération à une dépense prévue.
 */
export interface Rule {
  id: string
  categoryId: string
  plannedId?: string
  /** Texte recherché dans le libellé, sans tenir compte de la casse. */
  contains?: string
  /** Montant exact en centimes, pour distinguer deux virements au même libellé. */
  amount?: number
  /** Codes marchands (Trade Republic). */
  mcc?: string[]
  /**
   * Nom exact du marchand, sans tenir compte de la casse ni des espaces : mémoire d'un classement
   * validé, qui s'applique aux opérations suivantes du même marchand sans repasser par Gemini.
   */
  merchant?: string
}

/** Cibles mensuelles en centimes. */
export interface Targets {
  salary: number
  /** Enveloppe carte Trade Republic. */
  envelope: number
  /** Part de l'enveloppe prévue pour les courses ; le reste va à tout ce qui n'en est pas. */
  envelopeGroceries: number
  dca: number
  livretProvision: number
  /** Cible de chaque dépense prévue. */
  planned: Record<string, number>
}

export interface Settings {
  /** Premier mois où le fonctionnement à trois comptes s'applique ; avant, mois de rodage. */
  startMonth: string
  /** Matelas d'urgence sanctuarisé sur le Livret A. */
  livretFloor: number
  tranches: { amount: number; months: string[] }
  categories: Category[]
  planned: PlannedExpense[]
  /** Évaluées dans l'ordre : la première qui correspond l'emporte. */
  rules: Rule[]
  /** Cibles datées : un changement ne réécrit pas les mois antérieurs. Trié par `from`. */
  targetHistory: { from: string; targets: Targets }[]
  /** Catégorie choisie à la main pour une opération, prioritaire sur les règles. */
  assignments: Record<string, string>
  /**
   * Rattachement choisi à la main à une dépense prévue, prioritaire sur les règles ;
   * `NOT_PLANNED` détache une opération qu'une règle rattacherait.
   */
  plannedLinks: Record<string, string>
  /** Hypothèses de la projection du PEA. */
  projection: {
    /** Rendement annuel supposé (0.05 = 5 %). */
    annualRate: number
    years: number
    /** Valeur actuelle du PEA saisie à la main ; null = total investi connu des relevés. */
    peaValue: number | null
    /** Sommes versées sur le PEA avant le premier relevé importé ; absent = 0. */
    peaOpening?: number
  }
}

/** Réglages enregistrés d'un bloc ; les choix faits sur les opérations ont leur propre table. */
export type StoredSettings = Omit<Settings, 'assignments' | 'plannedLinks'>

/** Rattachement manuel qui détache une opération de toute dépense prévue. */
export const NOT_PLANNED = ''

/** Catégorie des courses : sa part carte se mesure à la cible « courses » de l'enveloppe. */
export const GROCERIES = 'daily'
/** Catégorie de repli quand rien ne classe l'opération. */
export const FALLBACK = 'misc'

/** Catégories système : déduites de l'opération (compte, rapprochement, salaire), jamais choisies. */
export const SALARY = 'salary'
export const INTEREST = 'interest'
export const INVESTMENT = 'investment'
export const SAVINGS = 'savings'
export const INTERNAL = 'internal'

const SYSTEM_KINDS: Record<string, CategoryKind> = {
  [SALARY]: 'income',
  [INTEREST]: 'income',
  [INVESTMENT]: 'savings',
  [SAVINGS]: 'savings',
  [INTERNAL]: 'transfer',
}

export const SYSTEM_CATEGORIES: Category[] = [
  { id: SALARY, name: 'Salaire', builtin: true },
  { id: INTEREST, name: 'Intérêts', builtin: true },
  { id: INVESTMENT, name: 'Investissement', builtin: true },
  { id: SAVINGS, name: 'Épargne', builtin: true },
  { id: INTERNAL, name: 'Virement interne', builtin: true },
]

export const isSystemCategory = (id: string) => id in SYSTEM_KINDS
export const categoryKind = (id: string): CategoryKind => SYSTEM_KINDS[id] ?? 'expense'

/**
 * Catégorie système d'une opération, ou `undefined` si c'est une dépense ou une recette à classer.
 * L'ordre compte : un virement interne reste interne même depuis le PEA.
 */
export function systemCategory(t: Transaction): string | undefined {
  if (t.flow === 'internal') return INTERNAL
  if (t.isSalary) return SALARY
  // Les intérêts du Livret A arrivent sans type propre : seul le libellé les distingue.
  if (t.kind === 'interest' || (t.account === 'livretA' && /int[ée]r[êe]ts/i.test(t.rawLabel))) return INTEREST
  if (t.account === 'pea' || t.kind === 'trade' || t.bankType?.includes('SAVEBACK')) return INVESTMENT
  if (t.account === 'livretA') return SAVINGS
  return undefined
}

/** Une opération se classe (règles, choix manuel, Gemini) si aucune catégorie système ne s'impose. */
export function isClassifiable(t: Transaction): boolean {
  return systemCategory(t) === undefined
}

const plannedRule = (plannedId: string, categoryId: string, contains: string): Rule => ({
  id: `r-${plannedId}-${slug(contains)}`,
  categoryId,
  plannedId,
  contains,
})
const keywords = (categoryId: string, words: string[]): Rule[] =>
  words.map((contains) => ({ id: `r-${categoryId}-${slug(contains)}`, categoryId, contains }))
const merchants = (categoryId: string, mcc: string[]): Rule => ({
  id: `r-${categoryId}-mcc`,
  categoryId,
  mcc,
})
function slug(text: string): string {
  // Le point est conservé : « MAIF » et « M.A.I.F » doivent donner deux identifiants distincts.
  return text.toLowerCase().replace(/[^a-z0-9.]+/g, '')
}

/**
 * Réglages d'une base vierge : des catégories et des règles génériques, aucun montant.
 * Les cibles, le bailleur, le calendrier d'épargne… sont propres à chacun et se règlent
 * dans l'application ; ils sont enregistrés dans Convex, jamais dans le code.
 */
export const DEFAULT_SETTINGS: Settings = {
  startMonth: '2000-01',
  livretFloor: 0,
  tranches: { amount: 0, months: [] },
  categories: [
    { id: 'housing', name: 'Logement' },
    { id: GROCERIES, name: 'Courses et quotidien', builtin: true },
    { id: 'outings', name: 'Restos et sorties' },
    { id: 'leisure', name: 'Loisirs et culture' },
    { id: 'transport', name: 'Transports' },
    { id: 'shopping', name: 'Shopping' },
    { id: 'travel', name: 'Vacances et voyages' },
    { id: 'subscriptions', name: 'Abonnements et services' },
    { id: 'health', name: 'Santé' },
    { id: 'finance', name: 'Banque et crédit' },
    { id: 'work', name: 'Dépenses pro' },
    { id: FALLBACK, name: 'Divers', builtin: true },
    ...SYSTEM_CATEGORIES,
  ],
  planned: [
    { id: 'rent', name: 'Loyer' },
    { id: 'loan', name: 'Crédit' },
    { id: 'commute', name: 'Abonnement transport' },
    { id: 'gas', name: 'Énergie' },
    { id: 'telecom', name: 'Box et mobile' },
    { id: 'tech', name: 'Abonnements logiciels' },
    { id: 'insurance', name: 'Assurance habitation' },
  ],
  rules: [
    // Dépenses prévues. Le loyer et le crédit dépendent d'un bénéficiaire : à régler soi-même.
    ...['MAX JEUNE', 'NAVIGO'].map((word) => plannedRule('commute', 'transport', word)),
    ...['EDF', 'ENGIE', 'TOTALENERGIES'].map((word) => plannedRule('gas', 'housing', word)),
    ...['BOUYGUES', 'ORANGE', 'SFR', 'FREE MOBILE'].map((word) => plannedRule('telecom', 'subscriptions', word)),
    ...['ANTHROPIC', 'OPENAI', 'CURSOR', 'GITHUB', 'VERCEL', 'CONVEX'].map((word) =>
      plannedRule('tech', 'subscriptions', word),
    ),
    ...['MAIF', 'M.A.I.F', 'MACIF', 'MATMUT'].map((word) => plannedRule('insurance', 'housing', word)),
    // Enseignes courantes. L'ordre compte : « Pluxee*MONOPRIX » est une course, pas un resto.
    ...keywords('subscriptions', ['AMAZON PRIME', 'NETFLIX', 'SPOTIFY', 'ICLOUD']),
    ...keywords(GROCERIES, ['MONOPRIX', 'U EXPRESS', 'CARREFOUR', 'LIDL', 'AUCHAN', 'LECLERC', 'FRANPRIX']),
    ...keywords('outings', ['UBER *EATS', 'DELIVEROO', 'PLUXEE', 'NEWREST', 'MCDONALD', 'BURGER KING']),
    ...keywords('housing', ['IKEA', 'MATHON', 'LEROY MERLIN', 'CASTORAMA']),
    ...keywords('shopping', ['AMAZON', 'PAYPAL', 'XIAOMI', 'FNAC', 'UNIQLO', 'RITUALS', 'ZARA', 'DECATHLON']),
    ...keywords('travel', ['SNCF', 'EASYJET', 'TRANSAVIA', 'AIRBNB', 'BOOKING']),
    ...keywords('transport', ['VELIB', 'YEGO', 'COOLTRA', 'BOLT', 'DOTT', 'LIME']),
    ...keywords('leisure', ['PISC ', 'ARKOSE', 'UGC']),
    ...keywords('health', ['PHARMACIE', 'DOCTOLIB']),
    ...keywords(FALLBACK, ['RETRAIT DAB', 'LYDIA']),
    // Codes marchands de la carte Trade Republic.
    merchants(GROCERIES, ['5411', '5422', '5451', '5462', '5499']),
    merchants('outings', ['5811', '5812', '5813', '5814']),
    merchants('transport', ['4111', '4121', '4131', '4789', '7512']),
    merchants('leisure', ['7832', '7922', '7941', '7991', '7997', '7999']),
    merchants('shopping', ['5311', '5651', '5691', '5732', '5942', '5945', '5999']),
    merchants('health', ['5912', '8011', '8021', '8062', '8099']),
  ],
  targetHistory: [
    {
      from: '2000-01',
      targets: {
        salary: 0,
        envelope: 0,
        envelopeGroceries: 0,
        dca: 0,
        livretProvision: 0,
        planned: {},
      },
    },
  ],
  assignments: {},
  plannedLinks: {},
  projection: { annualRate: 0.05, years: 10, peaValue: null },
}

/** Cibles en vigueur pour un mois : la dernière version datée au plus tard de ce mois. */
export function targetsFor(settings: Pick<Settings, 'targetHistory'>, month: string): Targets {
  const history = settings.targetHistory
  return (history.findLast((h) => h.from <= month) ?? history[0]).targets
}

/** Marge cible : salaire moins tout ce qui est planifié sur le compte courant. */
export function cushionTarget(settings: Pick<Settings, 'planned'>, targets: Targets): number {
  const planned = settings.planned.reduce((s, p) => s + (targets.planned[p.id] ?? 0), 0)
  return targets.salary - planned - targets.livretProvision - targets.envelope - targets.dca
}

/** Forme comparable d'un nom de marchand : casse et espaces ignorés. */
export const merchantKey = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase()

export function matchesRule(t: Transaction, r: Rule): boolean {
  if (r.amount !== undefined && r.amount !== t.amount) return false
  if (r.merchant !== undefined && merchantKey(r.merchant) !== merchantKey(t.label)) return false
  if (r.mcc && !r.mcc.includes(t.mcc ?? '')) return false
  if (r.contains) {
    const haystack = `${t.rawLabel} ${t.label} ${t.note ?? ''}`.toLowerCase()
    if (!haystack.includes(r.contains.toLowerCase())) return false
  }
  return r.contains !== undefined || r.mcc !== undefined || r.merchant !== undefined
}

/** Classement par le seul code marchand : un indice faible, que Gemini peut remettre en cause. */
export function isWeakRule(r: Rule | undefined): boolean {
  return !!r?.mcc && r.contains === undefined && r.merchant === undefined
}

export interface Resolution {
  categoryId: string
  /** Dépense prévue à laquelle l'opération est rattachée, le cas échéant. */
  plannedId?: string
  /** D'où vient la catégorie ; `system` : imposée par l'opération, elle ne se change pas. */
  source: 'system' | 'manual' | 'rule' | 'default'
  ruleId?: string
}

/**
 * Catégorie d'une opération : catégorie système, sinon choix manuel, puis première règle, puis
 * « Divers ». Le rattachement à une dépense prévue se résout à part, selon le même ordre.
 */
export function resolveCategory(t: Transaction, settings: Settings): Resolution {
  const system = systemCategory(t)
  if (system) return { categoryId: system, source: 'system' }

  // Une catégorie système ne se choisit pas : un choix ou une règle qui en vise une est ignoré.
  const usable = (id: string | undefined) =>
    id !== undefined && !isSystemCategory(id) && settings.categories.some((c) => c.id === id)
  const plannedId = resolvePlanned(t, settings)
  const withPlanned = plannedId ? { plannedId } : {}

  const manual = settings.assignments[t.id]
  if (usable(manual)) return { categoryId: manual, ...withPlanned, source: 'manual' }
  const rule = settings.rules.find((r) => usable(r.categoryId) && matchesRule(t, r))
  if (rule) return { categoryId: rule.categoryId, ...withPlanned, source: 'rule', ruleId: rule.id }
  return { categoryId: FALLBACK, ...withPlanned, source: 'default' }
}

/** Les dépenses prévues n'existent que sur le compte courant. */
function resolvePlanned(t: Transaction, settings: Settings): string | undefined {
  if (t.account !== 'bourso') return undefined
  const known = (id: string | undefined) => id !== undefined && settings.planned.some((p) => p.id === id)
  const manual = settings.plannedLinks[t.id]
  if (manual !== undefined) return known(manual) ? manual : undefined
  return settings.rules.find((r) => known(r.plannedId) && matchesRule(t, r))?.plannedId
}

/** Version du format des réglages enregistrés. */
export const SETTINGS_VERSION = 4
