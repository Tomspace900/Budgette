import { type Account, accountOf, accountType } from './accounts'
import type { AccountId, Transaction } from './types'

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
   * Nature de la catégorie, qui décide de sa place dans le budget ; absente, une dépense (ou la
   * nature d'origine d'une catégorie fournie). Dans une catégorie de dépense, une opération
   * positive est un remboursement qui vient en déduction.
   */
  nature?: CategoryNature
}

/**
 * - expense  : dépense (budget quotidien, dépense prévue ou exceptionnelle)
 * - income   : autre revenu (cadeau reçu, vente, intérêts…), hors budget, dans l'épargne réelle
 * - salary   : salaire, le revenu du budget
 * - savings  : argent mis de côté (Livret A, PEA), ni dépense ni revenu
 * - internal : virement entre mes comptes, neutre
 */
export type CategoryNature = 'expense' | 'income' | 'salary' | 'savings' | 'internal'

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
  /** Cible de l'objectif « Investissement » d'avant les objectifs ; lue par `goalTarget`. */
  dca: number
  /** Cible de l'objectif « Épargne » d'avant les objectifs ; lue par `goalTarget`. */
  livretProvision: number
  /** Cible de chaque objectif d'épargne. */
  goals?: Record<string, number>
  /** Cible de chaque dépense prévue. */
  planned: Record<string, number>
}

export interface Settings {
  /** Premier mois suivi avec ce budget ; avant, mois de rodage. */
  startMonth: string
  /** Matelas d'urgence sanctuarisé sur les livrets. */
  livretFloor: number
  /** Tranches du Livret A vers le PEA : plus utilisées, gardées pour le format enregistré. */
  tranches: { amount: number; months: string[] }
  /** Objectifs d'épargne ; absent, `DEFAULT_GOALS`. */
  savingsGoals?: SavingsGoal[]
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
  /**
   * Dépenses lissées dans la marge : nombre de mois (à partir du mois où elle passe) par
   * opération. Choix fait sur l'opération, comme une exceptionnelle.
   */
  smoothing: Record<string, number>
  /** Mes noms, tels que les banques les écrivent : un virement qui en porte un est à moi. */
  ownerNames?: string[]
  /**
   * Comptes suivis, découverts à l'import ; absent, ceux des premiers imports (voir `accountOf`).
   * Leur type décide de l'épargne, des placements et des virements toujours internes.
   */
  accounts?: Account[]
  /** Hypothèses de la projection des placements. */
  projection: {
    /** Rendement annuel supposé (0.05 = 5 %). */
    annualRate: number
    years: number
    /** Valeur actuelle des placements saisie à la main ; null = total investi connu des relevés. */
    peaValue: number | null
    /** Sommes investies avant le premier relevé importé ; absent = 0. */
    peaOpening?: number
  }
}

/**
 * Objectif d'épargne : ce qui est mis de côté (livrets) ou investi (placements) chaque mois, avec
 * une cible dans le budget. Chaque compte d'épargne ou de placement en rejoint un : celui qu'il a
 * choisi, sinon le premier de son type.
 */
export interface SavingsGoal {
  id: string
  name: string
  type: 'savings' | 'investment'
}

/** Objectifs d'une base vierge ; leurs identifiants reprennent les cibles d'avant les objectifs. */
export const DEFAULT_GOALS: SavingsGoal[] = [
  { id: 'dca', name: 'Investissement', type: 'investment' },
  { id: 'livret', name: 'Épargne', type: 'savings' },
]

export function goalsOf(settings: Pick<Settings, 'savingsGoals'>): SavingsGoal[] {
  return settings.savingsGoals ?? DEFAULT_GOALS
}

/** Objectif d'un compte, ou `undefined` pour un compte courant ou sans objectif de son type. */
export function goalOf(accountId: AccountId, settings: Pick<Settings, 'savingsGoals' | 'accounts'>): SavingsGoal | undefined {
  const account = accountOf(accountId, settings.accounts)
  if (account.type === 'current') return undefined
  const goals = goalsOf(settings).filter((g) => g.type === account.type)
  return goals.find((g) => g.id === account.goal) ?? goals[0]
}

/** Cible mensuelle d'un objectif ; les deux premiers reprennent les cibles d'avant les objectifs. */
export function goalTarget(goalId: string, targets: Targets): number {
  return targets.goals?.[goalId] ?? (goalId === 'dca' ? targets.dca : goalId === 'livret' ? targets.livretProvision : 0)
}

/** Réglages enregistrés d'un bloc ; les choix faits sur les opérations ont leur propre table. */
export type StoredSettings = Omit<Settings, 'assignments' | 'plannedLinks' | 'smoothing'>

/** Rattachement manuel qui détache une opération de toute dépense prévue. */
export const NOT_PLANNED = ''

/** Catégorie des courses : sa part du budget quotidien se mesure à la cible « courses ». */
export const GROCERIES = 'daily'
/** Catégorie de repli quand rien ne classe l'opération. */
export const FALLBACK = 'misc'
/** Catégorie de repli d'une rentrée d'argent que rien ne classe. */
export const OTHER_INCOME = 'otherIncome'

/**
 * Catégories fournies que l'application propose d'elle-même (salaire reconnu, virement rapproché,
 * livret, placement, intérêts). Ce sont des catégories comme les autres : visibles, renommables,
 * choisissables, et un choix manuel passe avant la détection.
 */
export const SALARY = 'salary'
export const INTEREST = 'interest'
export const INVESTMENT = 'investment'
export const SAVINGS = 'savings'
export const INTERNAL = 'internal'

/** Nature d'origine des catégories fournies, pour des réglages enregistrés avant les natures. */
const BUILTIN_NATURE: Record<string, CategoryNature> = {
  [SALARY]: 'salary',
  [INTEREST]: 'income',
  [INVESTMENT]: 'savings',
  [SAVINGS]: 'savings',
  [INTERNAL]: 'internal',
}

const DETECTED_CATEGORIES: Category[] = [
  { id: SALARY, name: 'Salaire', builtin: true, nature: 'salary' },
  { id: INTEREST, name: 'Intérêts', builtin: true, nature: 'income' },
  { id: INVESTMENT, name: 'Investissement', builtin: true, nature: 'savings' },
  { id: SAVINGS, name: 'Épargne', builtin: true, nature: 'savings' },
  { id: INTERNAL, name: 'Virement interne', builtin: true, nature: 'internal' },
]

/** Les catégories, telles qu'on les présente : par groupe de natures, dans cet ordre. */
export const CATEGORY_GROUPS: { title: string; natures: CategoryNature[] }[] = [
  { title: 'Dépenses', natures: ['expense'] },
  { title: 'Revenus', natures: ['salary', 'income'] },
  { title: 'Épargne et virements', natures: ['savings', 'internal'] },
]

/** Nature d'une catégorie ; une catégorie inconnue est une dépense. */
export function natureOf(id: string, settings: Pick<Settings, 'categories'>): CategoryNature {
  return settings.categories.find((c) => c.id === id)?.nature ?? BUILTIN_NATURE[id] ?? 'expense'
}

/** Nature de la catégorie d'une opération. */
export function transactionNature(t: Transaction, settings: Settings): CategoryNature {
  return natureOf(resolveCategory(t, settings).categoryId, settings)
}

/** Autre revenu : une opération dont la catégorie est de nature revenu. Hors marge. */
export function isOtherIncome(t: Transaction, settings: Settings): boolean {
  return transactionNature(t, settings) === 'income'
}

/**
 * Catégorie que l'application propose d'elle-même, ou `undefined`. L'ordre compte : un virement
 * interne reste interne même depuis le PEA.
 */
function detectedCategory(t: Transaction, accounts: Settings['accounts']): string | undefined {
  if (t.flow === 'internal') return INTERNAL
  if (t.isSalary) return SALARY
  const type = accountType(t, accounts)
  // Les intérêts d'un livret arrivent sans type propre : seul le libellé les distingue. Le
  // Saveback est une prime de Trade Republic : un revenu, comme les intérêts.
  if (t.kind === 'interest' || (type === 'savings' && /int[ée]r[êe]ts/i.test(t.rawLabel))) return INTEREST
  if (t.bankType?.includes('SAVEBACK')) return INTEREST
  if (type === 'investment' || t.kind === 'trade') return INVESTMENT
  if (type === 'savings') return SAVINGS
  return undefined
}

/** Catégories fournies manquant à des réglages enregistrés, à rajouter. */
export function missingBuiltinCategories(categories: Category[]): Category[] {
  return DEFAULT_SETTINGS.categories.filter((c) => c.builtin && !categories.some((x) => x.id === c.id))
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
 * Réglages d'une base vierge, pour tout le monde : des catégories, des dépenses prévues et des
 * règles génériques, aucun montant ni marchand propre à quelqu'un. Les cibles, le bailleur, les
 * abonnements… sont propres à chacun et se règlent dans l'application ; ils sont enregistrés dans
 * Convex, jamais dans le code.
 */
export const DEFAULT_SETTINGS: Settings = {
  startMonth: '2000-01',
  livretFloor: 0,
  tranches: { amount: 0, months: [] },
  categories: [
    { id: 'housing', name: 'Logement' },
    { id: GROCERIES, name: 'Courses et quotidien', builtin: true },
    { id: 'outings', name: 'Restos et sorties' },
    { id: 'transport', name: 'Transports' },
    { id: 'health', name: 'Santé' },
    { id: 'subscriptions', name: 'Abonnements et télécoms' },
    { id: 'shopping', name: 'Shopping' },
    { id: 'leisure', name: 'Loisirs et culture' },
    { id: 'travel', name: 'Vacances et voyages' },
    { id: 'kids', name: 'Enfants' },
    { id: 'taxes', name: 'Impôts et taxes' },
    { id: 'finance', name: 'Banque et assurances' },
    { id: 'giftsOut', name: 'Cadeaux et dons' },
    { id: FALLBACK, name: 'Divers', builtin: true },
    { id: 'benefits', name: 'Aides et allocations', nature: 'income' },
    { id: 'giftsIn', name: 'Cadeaux reçus', nature: 'income' },
    { id: OTHER_INCOME, name: 'Autres revenus', nature: 'income' },
    ...DETECTED_CATEGORIES,
  ],
  planned: [
    { id: 'rent', name: 'Loyer' },
    { id: 'loan', name: 'Crédit' },
    { id: 'gas', name: 'Énergie' },
    { id: 'telecom', name: 'Box et mobile' },
    { id: 'insurance', name: 'Assurances' },
    { id: 'commute', name: 'Abonnement transport' },
  ],
  rules: [
    // Dépenses prévues : seules les règles peuvent rattacher une opération à l'une d'elles. Seuls
    // les fournisseurs nationaux y figurent ; le loyer, le crédit et l'abonnement de transport
    // dépendent d'un bénéficiaire local, à régler soi-même. Le classement des autres marchands
    // revient à Gemini puis à la mémoire des marchands validés.
    ...['EDF', 'ENGIE', 'TOTALENERGIES'].map((word) => plannedRule('gas', 'housing', word)),
    ...['BOUYGUES', 'ORANGE', 'SFR', 'FREE MOBILE'].map((word) => plannedRule('telecom', 'subscriptions', word)),
    ...['MAIF', 'M.A.I.F', 'MACIF', 'MATMUT', 'MAAF', 'GMF', 'ALLIANZ'].map((word) =>
      plannedRule('insurance', 'finance', word),
    ),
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
  smoothing: {},
  projection: { annualRate: 0.05, years: 10, peaValue: null },
}

/** Cibles en vigueur pour un mois : la dernière version datée au plus tard de ce mois. */
export function targetsFor(settings: Pick<Settings, 'targetHistory'>, month: string): Targets {
  const history = settings.targetHistory
  return (history.findLast((h) => h.from <= month) ?? history[0]).targets
}

/** Marge cible : salaire moins tout ce qui est planifié. */
export function cushionTarget(settings: Pick<Settings, 'planned' | 'savingsGoals'>, targets: Targets): number {
  const planned = settings.planned.reduce((s, p) => s + monthlyShare(p, targets), 0)
  const goals = goalsOf(settings).reduce((s, g) => s + goalTarget(g.id, targets), 0)
  return targets.salary - planned - targets.envelope - goals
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
  /** D'où vient la catégorie ; `detected` : proposée par l'application d'après l'opération. */
  source: 'manual' | 'detected' | 'rule' | 'default'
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
 * Catégorie d'une opération : le choix manuel, sinon la catégorie détectée (salaire, virement
 * interne, livret, placement, intérêts), puis la première règle, puis la catégorie de repli. Le
 * rattachement à une dépense prévue se résout à part.
 */
export function resolveCategory(t: Transaction, settings: Settings): Resolution {
  const usable = (id: string | undefined) => id !== undefined && settings.categories.some((c) => c.id === id)
  const plannedId = resolvePlanned(t, settings)
  const withPlanned = plannedId ? { plannedId } : {}

  const manual = settings.assignments[t.id]
  if (usable(manual)) return { categoryId: manual, ...withPlanned, source: 'manual' }
  const detected = detectedCategory(t, settings.accounts)
  if (detected && usable(detected)) return { categoryId: detected, source: 'detected' }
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
