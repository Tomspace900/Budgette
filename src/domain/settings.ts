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
  /**
   * Nature d'une catégorie choisie par l'utilisateur ; absente, une dépense. Dans une catégorie de
   * revenu, une opération est un autre revenu (cadeau reçu, vente…), hors budget ; dans une
   * catégorie de dépense, une opération positive est un remboursement qui vient en déduction.
   */
  nature?: 'expense' | 'income'
}

/**
 * Nature d'une catégorie. Seules les dépenses comptent dans les totaux par catégorie ; les autres
 * natures sont celles des catégories système, déduites de l'opération elle-même.
 */
export type CategoryKind = 'expense' | 'income' | 'savings' | 'transfer'

/**
 * Dépense prévue (loyer, abonnements…), quel que soit le compte qui la paie, avec une cible
 * mensuelle. Ce n'est pas un classement : une opération rattachée garde sa catégorie et porte en
 * plus ce lien.
 */
export interface PlannedExpense {
  id: string
  name: string
  /**
   * Absente, mensuelle. Annuelle (assurance, taxe foncière…) : sa cible est un montant par an,
   * lissé dans la marge à 1/12 chaque mois, quel que soit le mois où elle passe.
   */
  period?: 'monthly' | 'yearly'
}

/** Part mensuelle d'une dépense prévue dans le budget : sa cible, ou 1/12 de sa cible annuelle. */
export function monthlyShare(planned: PlannedExpense, targets: Targets): number {
  const target = targets.planned[planned.id] ?? 0
  return planned.period === 'yearly' ? Math.round(target / 12) : target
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
  /** Budget quotidien : les dépenses ni prévues ni exceptionnelles, quel que soit le compte qui paie. */
  envelope: number
  /** Part du budget quotidien prévue pour les courses ; le reste va à tout ce qui n'en est pas. */
  envelopeGroceries: number
  dca: number
  livretProvision: number
  /** Cible de chaque dépense prévue. */
  planned: Record<string, number>
}

export interface Settings {
  /** Premier mois suivi avec ce budget ; avant, mois de rodage. */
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

/** Catégorie des courses : sa part du budget quotidien se mesure à la cible « courses ». */
export const GROCERIES = 'daily'
/** Catégorie de repli quand rien ne classe l'opération. */
export const FALLBACK = 'misc'
/** Catégorie de repli d'une rentrée d'argent que rien ne classe. */
export const OTHER_INCOME = 'otherIncome'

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

const SYSTEM_CATEGORIES: Category[] = [
  { id: SALARY, name: 'Salaire', builtin: true },
  { id: INTEREST, name: 'Intérêts', builtin: true },
  { id: INVESTMENT, name: 'Investissement', builtin: true },
  { id: SAVINGS, name: 'Épargne', builtin: true },
  { id: INTERNAL, name: 'Virement interne', builtin: true },
]

export const isSystemCategory = (id: string) => id in SYSTEM_KINDS
export function categoryKind(id: string, settings: Pick<Settings, 'categories'>): CategoryKind {
  return SYSTEM_KINDS[id] ?? (settings.categories.find((c) => c.id === id)?.nature === 'income' ? 'income' : 'expense')
}

/**
 * Autre revenu : une opération classée dans une catégorie de revenu, des intérêts ou du Saveback.
 * Il compte dans l'épargne réelle, jamais dans la marge.
 */
export function isOtherIncome(t: Transaction, settings: Settings): boolean {
  if (t.flow === 'internal' || t.isSalary) return false
  if (t.bankType?.includes('SAVEBACK')) return true
  const { categoryId } = resolveCategory(t, settings)
  return categoryId === INTEREST || (!isSystemCategory(categoryId) && categoryKind(categoryId, settings) === 'income')
}

/**
 * Catégorie système d'une opération, ou `undefined` si c'est une dépense ou une recette à classer.
 * L'ordre compte : un virement interne reste interne même depuis le PEA.
 */
function systemCategory(t: Transaction): string | undefined {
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
    { id: 'giftsOut', name: 'Cadeaux offerts' },
    { id: FALLBACK, name: 'Divers', builtin: true },
    { id: 'giftsIn', name: 'Cadeaux reçus', nature: 'income' },
    { id: OTHER_INCOME, name: 'Autres revenus', nature: 'income' },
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
    // Dépenses prévues : seules les règles peuvent rattacher une opération à l'une d'elles. Le
    // loyer et le crédit dépendent d'un bénéficiaire : à régler soi-même. Le classement des
    // autres marchands revient à Gemini puis à la mémoire des marchands validés.
    ...['MAX JEUNE', 'NAVIGO'].map((word) => plannedRule('commute', 'transport', word)),
    ...['EDF', 'ENGIE', 'TOTALENERGIES'].map((word) => plannedRule('gas', 'housing', word)),
    ...['BOUYGUES', 'ORANGE', 'SFR', 'FREE MOBILE'].map((word) => plannedRule('telecom', 'subscriptions', word)),
    ...['ANTHROPIC', 'OPENAI', 'CURSOR', 'GITHUB', 'VERCEL', 'CONVEX'].map((word) =>
      plannedRule('tech', 'subscriptions', word),
    ),
    ...['MAIF', 'M.A.I.F', 'MACIF', 'MATMUT'].map((word) => plannedRule('insurance', 'housing', word)),
    // Décisions plutôt que classements : rien à demander à Gemini sur un retrait ou un Lydia.
    ...keywords(FALLBACK, ['RETRAIT DAB', 'LYDIA']),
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

/** Marge cible : salaire moins tout ce qui est planifié. */
export function cushionTarget(settings: Pick<Settings, 'planned'>, targets: Targets): number {
  const planned = settings.planned.reduce((s, p) => s + monthlyShare(p, targets), 0)
  return targets.salary - planned - targets.livretProvision - targets.envelope - targets.dca
}

/** Forme comparable d'un nom de marchand : casse et espaces ignorés. */
export const merchantKey = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase()

function matchesRule(t: Transaction, r: Rule): boolean {
  if (r.amount !== undefined && r.amount !== t.amount) return false
  if (r.merchant !== undefined && merchantKey(r.merchant) !== merchantKey(t.label)) return false
  if (r.mcc && !r.mcc.includes(t.mcc ?? '')) return false
  if (r.contains) {
    const haystack = `${t.rawLabel} ${t.label} ${t.note ?? ''}`.toLowerCase()
    if (!haystack.includes(r.contains.toLowerCase())) return false
  }
  return r.contains !== undefined || r.mcc !== undefined || r.merchant !== undefined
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
 * Repli d'une opération que rien ne classe : « Divers » pour une dépense ; pour une rentrée
 * d'argent, la catégorie de revenu « Autres revenus » (celle d'une base vierge, ou une catégorie
 * de revenu créée sous ce nom), à défaut « Divers ».
 */
export function fallbackCategory(t: Transaction, settings: Pick<Settings, 'categories'>): string {
  if (t.amount <= 0) return FALLBACK
  const income = settings.categories.filter((c) => c.nature === 'income')
  const named = (c: Category) => c.name.trim().toLowerCase() === 'autres revenus'
  return (income.find((c) => c.id === OTHER_INCOME) ?? income.find(named))?.id ?? FALLBACK
}

/**
 * Catégorie d'une opération : catégorie système, sinon choix manuel, puis première règle, puis
 * la catégorie de repli. Le rattachement à une dépense prévue se résout à part, selon le même
 * ordre.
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
  return { categoryId: fallbackCategory(t, settings), ...withPlanned, source: 'default' }
}

/** Rattachement à une dépense prévue, quel que soit le compte qui a payé. */
function resolvePlanned(t: Transaction, settings: Settings): string | undefined {
  const known = (id: string | undefined) => id !== undefined && settings.planned.some((p) => p.id === id)
  const manual = settings.plannedLinks[t.id]
  if (manual !== undefined) return known(manual) ? manual : undefined
  return settings.rules.find((r) => known(r.plannedId) && matchesRule(t, r))?.plannedId
}

/**
 * Règles d'enseignes et de codes marchands autrefois fournies avec l'application, encore présentes
 * dans des réglages enregistrés : réglées sur un seul mois de relevés, elles classaient en silence
 * des opérations que Gemini ne revoyait jamais. Les règles fournies qui rattachent à une dépense
 * prévue, et celles qui laissent en « Divers », restent.
 */
export function isRetiredRule(rule: Rule): boolean {
  return rule.id.startsWith('r-') && rule.plannedId === undefined && rule.categoryId !== FALLBACK
}

/** Version du format des réglages enregistrés. */
export const SETTINGS_VERSION = 4
