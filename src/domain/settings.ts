import { type Account, accountOf, accountType } from './accounts'
import { shiftMonth } from './budgetMonth'
import type { AccountId, Transaction } from './types'

/**
 * Catégorie d'une opération : le seul classement de l'app. Toute opération en a une, qu'elle soit
 * une dépense, un revenu, un placement ou un virement entre ses comptes.
 */
export interface Category {
  id: string
  name: string
  /** Plus utilisé (voir `isRequiredCategory`), gardé pour le format enregistré. */
  builtin?: boolean
  /** Icône et couleur choisies ; absentes, `categoryStyle` fournit celles par défaut. */
  icon?: string
  color?: string
  /**
   * Nature de la catégorie, qui décide de sa place dans le budget ; absente, une dépense. Dans une
   * catégorie de dépense, une opération positive est un remboursement qui vient en déduction.
   */
  nature?: CategoryNature
  /**
   * Plus utilisé, gardé pour le format enregistré : une catégorie ne rattache à aucun poste
   * prévu, seules les règles et les choix manuels le font.
   */
  plannedId?: string
}

/**
 * Enveloppe du budget quotidien (Essentiel, Plaisir…) : les dépenses de ses catégories qu'aucune
 * règle ni aucun choix ne rattache à une dépense prévue. Leur somme est le budget quotidien.
 */
export interface Envelope {
  id: string
  name: string
}

/** Revenu prévu (Salaire…), alimenté comme une dépense prévue : par les règles et les choix manuels. */
export interface ExpectedIncome {
  id: string
  name: string
}

/** Enveloppes d'une base vierge ; leurs identifiants reprennent les parts d'avant les enveloppes. */
export const DEFAULT_ENVELOPES: Envelope[] = [
  { id: 'essential', name: 'Essentiel' },
  { id: 'pleasure', name: 'Plaisir' },
]

/** Revenu prévu d'une base vierge ; son identifiant reprend celui de l'ancien salaire. */
export const DEFAULT_INCOMES: ExpectedIncome[] = [{ id: 'salary', name: 'Salaire' }]

export function envelopesOf(settings: Pick<Settings, 'envelopes'>): Envelope[] {
  return settings.envelopes?.length ? settings.envelopes : DEFAULT_ENVELOPES
}

export function incomesOf(settings: Pick<Settings, 'incomes'>): ExpectedIncome[] {
  return settings.incomes ?? DEFAULT_INCOMES
}

/** Revenu de référence : celui choisi, sinon le premier ; `undefined` sans revenu prévu. */
export function referenceIncomeOf(settings: Pick<Settings, 'incomes' | 'referenceIncome'>): string | undefined {
  const incomes = incomesOf(settings)
  return (incomes.find((i) => i.id === settings.referenceIncome) ?? incomes[0])?.id
}

/**
 * Enveloppe d'une catégorie de dépense dans un budget : la sienne, sinon l'enveloppe par défaut du
 * budget, sinon sa première ; `undefined` pour un budget sans enveloppe.
 */
export function envelopeOf(
  categoryId: string,
  settings: Pick<Settings, 'envelopes'>,
  targets: Pick<Targets, 'envelopes' | 'parts' | 'defaultEnvelope'>,
): string | undefined {
  const envelopes = envelopesIn(settings, targets)
  const known = (id: string | undefined) => id !== undefined && envelopes.some((e) => e.id === id)
  const own = targets.parts[categoryId]
  if (known(own)) return own
  return known(targets.defaultEnvelope) ? targets.defaultEnvelope : envelopes[0]?.id
}

/** Enveloppe d'une catégorie de dépense dans le budget d'un mois. */
export function envelopeAt(
  categoryId: string,
  settings: Pick<Settings, 'envelopes' | 'targetHistory'>,
  month: string,
): Envelope | undefined {
  const id = envelopeOf(categoryId, settings, targetsFor(settings, month))
  return envelopesOf(settings).find((e) => e.id === id)
}

/** Nature des opérations qu'un poste rattaché reçoit. */
export const POSTE_NATURE = { planned: 'expense', income: 'income', goal: 'savings' } as const

/**
 * Poste d'un identifiant de rattachement (`Rule.plannedId`, `plannedLinks`) : une dépense prévue,
 * un revenu prévu ou un objectif d'épargne. Seules une règle ou un choix manuel y rattachent une
 * opération, et seulement une opération de même nature (`POSTE_NATURE`).
 */
export function plannedPoste(
  id: string | undefined,
  settings: Pick<Settings, 'planned' | 'incomes' | 'savingsGoals'>,
): { id: string; name: string; kind: keyof typeof POSTE_NATURE } | undefined {
  if (id === undefined) return undefined
  const planned = settings.planned.find((p) => p.id === id)
  if (planned) return { id, name: planned.name, kind: 'planned' }
  const income = incomesOf(settings).find((i) => i.id === id)
  if (income) return { id, name: income.name, kind: 'income' }
  const goal = goalsOf(settings).find((g) => g.id === id)
  return goal ? { id, name: goal.name, kind: 'goal' } : undefined
}

/** Postes auxquels une opération d'une nature se rattache, dans l'ordre du budget. */
export function postesFor(
  nature: CategoryNature,
  settings: Pick<Settings, 'planned' | 'incomes' | 'savingsGoals'>,
): { id: string; name: string }[] {
  if (nature === 'expense') return settings.planned
  if (nature === 'income') return incomesOf(settings)
  if (nature === 'savings') return goalsOf(settings)
  return []
}

/**
 * - expense  : dépense (budget quotidien, dépense prévue ou exceptionnelle)
 * - income   : revenu (salaire, cadeau reçu, vente, intérêts…), qui alimente la marge
 * - savings  : argent mis de côté (Livret A, PEA), ni dépense ni revenu
 * - internal : virement entre mes comptes, neutre
 */
export type CategoryNature = 'expense' | 'income' | 'savings' | 'internal'

/**
 * Dépense prévue (loyer, abonnements…), quel que soit le compte qui la paie, avec une cible
 * mensuelle. Ce n'est pas un classement : une opération rattachée garde sa catégorie et porte en
 * plus ce lien.
 */
export interface PlannedExpense {
  id: string
  name: string
  /**
   * Absente, mensuelle. Annuelle (assurance, abonnement annuel, taxe foncière…) : sa cible est un
   * montant par an, attendu à 1/12 chaque mois ; chacun de ses paiements se lisse sur douze mois.
   */
  period?: 'monthly' | 'yearly'
  /** Paiements par an : plus utilisé, gardé pour le format enregistré. */
  payments?: number
}

/** Part mensuelle d'une dépense prévue dans le budget : sa cible, ou 1/12 de sa cible annuelle. */
export function monthlyShare(planned: PlannedExpense, targets: Targets): number {
  const target = targets.planned[planned.id] ?? 0
  return planned.period === 'yearly' ? Math.round(target / 12) : target
}

/**
 * Toutes les conditions renseignées doivent être vraies. Une règle donne une catégorie et, au
 * besoin, rattache l'opération à un poste prévu : une dépense prévue ou un revenu prévu. Il lui faut au moins un libellé, un marchand,
 * un code marchand ou un compte : un montant seul classerait n'importe quoi (`isValidRule`).
 */
export interface Rule {
  id: string
  categoryId: string
  plannedId?: string
  /**
   * Condition « libellé contient » : texte recherché dans le libellé brut, le libellé affiché et
   * la note, sans tenir compte de la casse.
   */
  contains?: string
  /** Montant exact en centimes, signé (négatif : un débit), pour distinguer deux virements au même libellé. */
  amount?: number
  /** Compte de l'opération. */
  account?: AccountId
  /** Codes marchands (Trade Republic). */
  mcc?: string[]
  /**
   * Condition « libellé est exactement » : le libellé affiché, sans tenir compte de la casse ni
   * des espaces. Le nom du champ date du temps où il ne servait qu'à mémoriser un marchand.
   */
  merchant?: string
}

/**
 * Cibles mensuelles d'un budget, en centimes. Une dépense prévue, un revenu prévu ou un objectif
 * fait partie du budget s'il y a une cible, même nulle (`plannedIn`, `incomesIn`, `goalsIn`) ; les
 * enveloppes valent pour tous les budgets, une enveloppe sans cible y est à zéro.
 */
export interface Targets {
  /**
   * Cibles d'avant les listes (salaire, budget quotidien et sa part « Essentiel », investissement,
   * épargne) : plus utilisées, toujours à zéro, gardées pour le format enregistré.
   */
  salary: number
  envelope: number
  envelopeGroceries: number
  dca: number
  livretProvision: number
  /** Cible de chaque revenu prévu du budget. */
  incomes: Record<string, number>
  /** Cible de chaque enveloppe. */
  envelopes: Record<string, number>
  /** Cible de chaque objectif d'épargne du budget. */
  goals: Record<string, number>
  /** Cible de chaque dépense prévue du budget. */
  planned: Record<string, number>
  /**
   * Enveloppe de chaque catégorie de dépense dans ce budget (`envelopeOf`) ; une catégorie absente
   * va dans l'enveloppe par défaut.
   */
  parts: Record<string, string>
  /** Enveloppe par défaut du budget, l'une des siennes ; vide sans enveloppe. */
  defaultEnvelope: string
}

export interface Settings {
  /** Plus utilisé : le suivi commence au premier budget (`trackingStart`). Gardé pour le format enregistré. */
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
   * Rattachement choisi à la main à un poste prévu (dépense ou revenu prévu), prioritaire sur
   * les règles ; `NOT_PLANNED` détache une opération qu'une règle rattacherait.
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
   * Comptes déclarés ; absent, aucun. Un import rattache chaque ligne au compte de même banque et
   * même numéro. Leur type décide de l'épargne, des placements et des virements toujours internes.
   */
  accounts?: Account[]
  /**
   * Comptes d'épargne et de placement qui ont déjà reçu leur règle « compte → catégorie »
   * (`withAccountRules`) : une règle supprimée ne revient pas.
   */
  accountRules?: AccountId[]
  /** Enveloppes du budget quotidien, une au moins ; absent, `DEFAULT_ENVELOPES`. */
  envelopes?: Envelope[]
  /** Revenus prévus ; absent, `DEFAULT_INCOMES`. */
  incomes?: ExpectedIncome[]
  /**
   * Revenu de référence (`referenceIncomeOf`) : versé à partir du 25, il finance le mois suivant.
   */
  referenceIncome?: string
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

/** Cible mensuelle d'un objectif ; hors du budget, zéro. */
export function goalTarget(goalId: string, targets: Targets): number {
  return targets.goals[goalId] ?? 0
}

/** Cible mensuelle d'une enveloppe. */
export function envelopeTarget(envelopeId: string, targets: Targets): number {
  return targets.envelopes[envelopeId] ?? 0
}

/** Cible mensuelle d'un revenu prévu ; hors du budget, zéro. */
export function incomeTarget(incomeId: string, targets: Targets): number {
  return targets.incomes[incomeId] ?? 0
}

const has = (record: Record<string, number>, id: string) => Object.hasOwn(record, id)

/** Dépenses prévues d'un budget : celles qui y ont une cible, même nulle. */
export function plannedIn(settings: Pick<Settings, 'planned'>, targets: Targets): PlannedExpense[] {
  return settings.planned.filter((p) => has(targets.planned, p.id))
}

/** Enveloppes d'un budget : celles qui y ont une cible, même nulle. */
export function envelopesIn(settings: Pick<Settings, 'envelopes'>, targets: Pick<Targets, 'envelopes'>): Envelope[] {
  return envelopesOf(settings).filter((e) => has(targets.envelopes, e.id))
}

/** Revenus prévus d'un budget : ceux qui y ont une cible, même nulle. */
export function incomesIn(settings: Pick<Settings, 'incomes'>, targets: Targets): ExpectedIncome[] {
  return incomesOf(settings).filter((i) => has(targets.incomes, i.id))
}

/** Objectifs d'épargne d'un budget : ceux qui y ont une cible, même nulle. */
export function goalsIn(settings: Pick<Settings, 'savingsGoals'>, targets: Targets): SavingsGoal[] {
  return goalsOf(settings).filter((g) => has(targets.goals, g.id))
}

/** Liste des cibles d'une ligne du budget (dépense prévue, revenu prévu, enveloppe ou objectif). */
export type LineKind = 'planned' | 'incomes' | 'envelopes' | 'goals'

/** Montant d'une ligne dans le budget le plus récent qui la porte, pour la reprendre ailleurs. */
export function lastTarget(settings: Pick<Settings, 'targetHistory'>, kind: LineKind, id: string): number {
  return settings.targetHistory.findLast((h) => has(h.targets[kind], id))?.targets[kind][id] ?? 0
}

/** Cibles sans une enveloppe : elle sort du budget, ses catégories vont dans l'enveloppe par défaut. */
export function withoutEnvelope(targets: Targets, id: string): Targets {
  const { [id]: _, ...envelopes } = targets.envelopes
  const parts = Object.fromEntries(Object.entries(targets.parts).filter(([, e]) => e !== id))
  return { ...targets, envelopes, parts }
}

/** Cibles sans une ligne : elle sort du budget. */
export function withoutLine(targets: Targets, kind: LineKind, id: string): Targets {
  const { [id]: _, ...rest } = targets[kind]
  return { ...targets, [kind]: rest }
}

/** Réglages enregistrés d'un bloc ; les choix faits sur les opérations ont leur propre table. */
export type StoredSettings = Omit<Settings, 'assignments' | 'plannedLinks' | 'smoothing'>

/** Rattachement manuel qui détache une opération de toute dépense prévue. */
export const NOT_PLANNED = ''

/** Catégorie des courses. */
export const GROCERIES = 'daily'
/** Catégorie de repli quand rien ne classe l'opération. */
export const FALLBACK = 'misc'
/** Catégorie de repli d'une rentrée d'argent que rien ne classe. */
export const OTHER_INCOME = 'otherIncome'
/** Catégorie des virements entre mes comptes, seule que l'application donne d'elle-même. */
export const INTERNAL = 'internal'
/** Catégories standard d'une base vierge, sans rôle particulier dans les calculs. */
export const SALARY = 'salary'
export const INTEREST = 'interest'
export const INVESTMENT = 'investment'
export const SAVINGS = 'savings'


/** Les catégories, telles qu'on les présente : par groupe de natures, dans cet ordre. */
export const CATEGORY_GROUPS: { title: string; natures: CategoryNature[] }[] = [
  { title: 'Dépenses', natures: ['expense'] },
  { title: 'Revenus', natures: ['income'] },
  { title: 'Épargne et virements', natures: ['savings', 'internal'] },
]

/** Nature d'une catégorie ; une catégorie inconnue est une dépense. */
export function natureOf(id: string, settings: Pick<Settings, 'categories'>): CategoryNature {
  return settings.categories.find((c) => c.id === id)?.nature ?? 'expense'
}

/** Nature de la catégorie d'une opération. */
export function transactionNature(t: Transaction, settings: Settings): CategoryNature {
  return natureOf(resolveCategory(t, settings).categoryId, settings)
}

/** Opération du revenu de référence (le salaire) : un revenu rattaché à ce revenu prévu. */
export function isReferenceIncome(t: Transaction, settings: Settings): boolean {
  const reference = referenceIncomeOf(settings)
  if (reference === undefined) return false
  const { categoryId, plannedId } = resolveCategory(t, settings)
  return plannedId === reference && natureOf(categoryId, settings) === 'income'
}

/**
 * Catégories que le code désigne, ni supprimables ni de nature modifiable : les replis
 * (« Divers », « Autres revenus ») et les virements internes.
 */
const REQUIRED_CATEGORIES = [FALLBACK, OTHER_INCOME, INTERNAL]

export function isRequiredCategory(id: string): boolean {
  return REQUIRED_CATEGORIES.includes(id)
}

/** Catégories indispensables manquant à des réglages enregistrés, à rajouter. */
export function missingRequiredCategories(categories: Category[]): Category[] {
  return DEFAULT_SETTINGS.categories.filter((c) => isRequiredCategory(c.id) && !categories.some((x) => x.id === c.id))
}

/** Enveloppe de chaque catégorie de dépense dans le budget d'une base vierge. */
const DEFAULT_PARTS: Record<string, string> = {
  housing: 'essential',
  [GROCERIES]: 'essential',
  outings: 'pleasure',
  transport: 'essential',
  health: 'essential',
  subscriptions: 'pleasure',
  shopping: 'pleasure',
  leisure: 'pleasure',
  travel: 'pleasure',
  kids: 'essential',
  taxes: 'essential',
  finance: 'essential',
  giftsOut: 'pleasure',
  [FALLBACK]: 'pleasure',
}

/**
 * Réglages d'une base vierge, pour tout le monde : des catégories standard, à renommer ou supprimer,
 * et deux objectifs d'épargne ; aucun compte, aucun montant, aucune dépense prévue, aucune règle.
 * Ce qui est propre à chacun se règle dans l'application et vit dans Convex, jamais dans le code.
 */
export const DEFAULT_SETTINGS: Settings = {
  startMonth: '2000-01',
  livretFloor: 0,
  tranches: { amount: 0, months: [] },
  categories: [
    { id: 'housing', name: 'Logement' },
    { id: GROCERIES, name: 'Courses et quotidien' },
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
    { id: FALLBACK, name: 'Divers' },
    { id: SALARY, name: 'Salaire', nature: 'income' },
    { id: 'benefits', name: 'Aides et allocations', nature: 'income' },
    { id: 'giftsIn', name: 'Cadeaux reçus', nature: 'income' },
    { id: INTEREST, name: 'Intérêts', nature: 'income' },
    { id: OTHER_INCOME, name: 'Autres revenus', nature: 'income' },
    { id: SAVINGS, name: 'Épargne', nature: 'savings' },
    { id: INVESTMENT, name: 'Investissement', nature: 'savings' },
    { id: INTERNAL, name: 'Virement interne', nature: 'internal' },
  ],
  envelopes: DEFAULT_ENVELOPES,
  incomes: DEFAULT_INCOMES,
  referenceIncome: 'salary',
  // Dépenses prévues et règles sont propres à chacun : une base vierge n'en a aucune.
  planned: [],
  rules: [],
  targetHistory: [
    {
      from: '2000-01',
      targets: {
        salary: 0,
        envelope: 0,
        envelopeGroceries: 0,
        dca: 0,
        livretProvision: 0,
        incomes: { salary: 0 },
        envelopes: { essential: 0, pleasure: 0 },
        goals: { dca: 0, livret: 0 },
        planned: {},
        parts: DEFAULT_PARTS,
        defaultEnvelope: 'pleasure',
      },
    },
  ],
  assignments: {},
  plannedLinks: {},
  smoothing: {},
  projection: { annualRate: 0.05, years: 10, peaValue: null },
}

/** Cibles d'un mois sans budget : toutes à zéro. */
export const EMPTY_TARGETS: Targets = {
  salary: 0,
  envelope: 0,
  envelopeGroceries: 0,
  dca: 0,
  livretProvision: 0,
  incomes: {},
  envelopes: {},
  goals: {},
  planned: {},
  parts: {},
  defaultEnvelope: '',
}

/**
 * Cibles en vigueur pour un mois : celles du budget daté au plus tard de ce mois ; avant le premier
 * budget, aucune.
 */
export function targetsFor(settings: Pick<Settings, 'targetHistory'>, month: string): Targets {
  return settings.targetHistory.findLast((h) => h.from <= month)?.targets ?? EMPTY_TARGETS
}

/** Toutes les cibles à zéro : un budget qui ne fixe rien (celui d'une base vierge). */
function isEmptyTargets(targets: Targets): boolean {
  const { parts: _parts, defaultEnvelope: _default, ...amounts } = targets
  const values = Object.values(amounts).flatMap((v) => (typeof v === 'number' ? [v] : Object.values(v ?? {})))
  return values.every((v) => v === 0)
}

/**
 * Un budget : ses cibles, de son premier mois jusqu'au mois d'avant le budget suivant (`to`
 * absent : sans fin). Les budgets se suivent, sans trou ni chevauchement.
 */
export interface BudgetPeriod {
  from: string
  to?: string
  targets: Targets
}

/**
 * Budgets, du plus ancien au plus récent, à partir du premier qui fixe un montant : les cibles à
 * zéro d'avant (une base vierge) n'en sont pas. Un budget vierge ajouté après en est un.
 */
export function budgetPeriods(settings: Pick<Settings, 'targetHistory'>): BudgetPeriod[] {
  const history = settings.targetHistory
  const first = history.findIndex((h) => !isEmptyTargets(h.targets))
  if (first < 0) return []
  return history.slice(first).map((h, i, list) => {
    const next = list[i + 1]
    return { from: h.from, ...(next ? { to: shiftMonth(next.from, -1) } : {}), targets: h.targets }
  })
}

/** Budget d'un mois, ou `undefined` pour un mois sans budget. */
export function periodAt(periods: BudgetPeriod[], month: string): BudgetPeriod | undefined {
  return periods.find((p) => p.from <= month && (p.to === undefined || month <= p.to))
}

/**
 * Premier mois du budget à modifier pour un mois : celui du budget qui le couvre ; sans budget, le
 * mois lui-même, qui en commence un.
 */
export function budgetStart(settings: Pick<Settings, 'targetHistory'>, month: string): string {
  return periodAt(budgetPeriods(settings), month)?.from ?? month
}

/** Début du suivi : le premier budget. La marge se cumule à partir de lui ; avant, rien. */
export function trackingStart(settings: Pick<Settings, 'targetHistory'>): string | undefined {
  return budgetPeriods(settings)[0]?.from
}

type History = Settings['targetHistory']

/**
 * Budget dont un nouveau, commencé en `month`, reprend les montants : celui qu'il coupe, sinon le
 * premier qui le suit.
 */
export function budgetToCopy(settings: Pick<Settings, 'targetHistory'>, month: string): BudgetPeriod | undefined {
  const periods = budgetPeriods(settings)
  return periodAt(periods, month) ?? periods.find((p) => p.from > month)
}

/**
 * Cibles d'un budget vierge : aucune ligne, sauf les enveloppes du budget qu'il coupe, à zéro, avec
 * leurs catégories : le budget quotidien a toujours où aller.
 */
function blankTargets(source: BudgetPeriod | undefined): Targets {
  if (!source) return EMPTY_TARGETS
  const envelopes = Object.fromEntries(Object.keys(source.targets.envelopes).map((id) => [id, 0]))
  const { parts, defaultEnvelope } = source.targets
  return { ...EMPTY_TARGETS, envelopes, parts, defaultEnvelope }
}

/**
 * Nouveau budget à partir d'un mois ; il dure jusqu'au budget suivant. Il reprend les montants du
 * budget qui commence en `copy` (par défaut `budgetToCopy`), ou part vierge avec `copy` à `null`
 * (`blankTargets`), seulement après le premier budget : avant, il n'en serait pas un.
 */
export function withNewBudget(history: History, from: string, copy?: string | null): History {
  const settings = { targetHistory: history }
  const periods = budgetPeriods(settings)
  if (!periods.length || history.some((h) => h.from === from)) return history
  let targets: Targets | undefined
  if (copy === null) targets = from > periods[0].from ? blankTargets(budgetToCopy(settings, from)) : undefined
  else if (copy === undefined) targets = budgetToCopy(settings, from)?.targets
  else targets = periods.find((p) => p.from === copy)?.targets
  if (!targets) return history
  return [...history, { from, targets }].sort((a, b) => a.from.localeCompare(b.from))
}

/** Budget qui commence désormais en `to` : ses voisins s'ajustent, sans trou. */
export function withMovedBudget(history: History, from: string, to: string): History {
  const moved = history.find((h) => h.from === from)
  if (!moved || history.some((h) => h.from === to)) return history
  return [...history.filter((h) => h !== moved), { from: to, targets: moved.targets }].sort((a, b) =>
    a.from.localeCompare(b.from),
  )
}

/** Budget supprimé : ses mois reviennent au budget d'avant (ou à aucun). */
export function withoutBudget(history: History, from: string): History {
  return history.filter((h) => h.from !== from)
}

/** Total prévu du budget quotidien : la somme des enveloppes. */
export function envelopesTarget(settings: Pick<Settings, 'envelopes'>, targets: Targets): number {
  return envelopesIn(settings, targets).reduce((s, e) => s + envelopeTarget(e.id, targets), 0)
}

/** Marge cible : revenus prévus moins tout ce qui est planifié. */
export function cushionTarget(
  settings: Pick<Settings, 'planned' | 'savingsGoals' | 'envelopes' | 'incomes'>,
  targets: Targets,
): number {
  const incomes = incomesIn(settings, targets).reduce((s, i) => s + incomeTarget(i.id, targets), 0)
  const planned = plannedIn(settings, targets).reduce((s, p) => s + monthlyShare(p, targets), 0)
  const goals = goalsIn(settings, targets).reduce((s, g) => s + goalTarget(g.id, targets), 0)
  return incomes - planned - envelopesTarget(settings, targets) - goals
}

/** Forme comparable d'un libellé affiché : casse et espaces ignorés. */
export const merchantKey = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase()

/** Une règle a au moins une condition qui désigne des opérations : un montant seul n'en est pas une. */
export function isValidRule(r: Omit<Rule, 'id'>): boolean {
  return !!r.contains?.trim() || r.merchant !== undefined || r.mcc !== undefined || r.account !== undefined
}

/** Vrai quand toutes les conditions de la règle sont remplies par l'opération. */
export function ruleMatches(t: Transaction, r: Omit<Rule, 'id'>): boolean {
  return matchesRule(t, r)
}

function matchesRule(t: Transaction, r: Omit<Rule, 'id'>): boolean {
  if (!isValidRule(r)) return false
  if (r.amount !== undefined && r.amount !== t.amount) return false
  if (r.account !== undefined && r.account !== t.account) return false
  if (r.merchant !== undefined && merchantKey(r.merchant) !== merchantKey(t.label)) return false
  if (r.mcc && !r.mcc.includes(t.mcc ?? '')) return false
  if (r.contains) {
    const haystack = `${t.rawLabel} ${t.label} ${t.note ?? ''}`.toLowerCase()
    if (!haystack.includes(r.contains.toLowerCase())) return false
  }
  return true
}

/** Nombre de conditions d'une règle : plus il y en a, plus elle est précise. */
export function ruleSpecificity(r: Rule): number {
  return [r.contains?.trim() || undefined, r.merchant, r.mcc, r.amount, r.account].filter((c) => c !== undefined).length
}

const ordered = new WeakMap<Rule[], Rule[]>()

/**
 * Règles dans l'ordre où elles s'appliquent : la plus précise d'abord (« libellé et montant »
 * avant « libellé »), à précision égale dans l'ordre enregistré (une règle créée passe devant).
 */
export function rulesInOrder(rules: Rule[]): Rule[] {
  let list = ordered.get(rules)
  if (!list) {
    list = rules
      .map((rule, i) => ({ rule, i, n: ruleSpecificity(rule) }))
      .sort((a, b) => b.n - a.n || a.i - b.i)
      .map((x) => x.rule)
    ordered.set(rules, list)
  }
  return list
}

/** Condition principale d'une règle, telle qu'on la lit ; montant et compte s'affichent à part. */
export function ruleCondition(rule: Pick<Rule, 'merchant' | 'mcc' | 'contains' | 'account'>, accounts: readonly Account[] = []): string {
  if (rule.merchant !== undefined) return `« ${rule.merchant} » exactement`
  if (rule.mcc) return `Code marchand ${rule.mcc.join(', ')}`
  if (rule.contains?.trim()) return `« ${rule.contains} »`
  return rule.account !== undefined ? accountOf(rule.account, accounts).name : 'Sans condition'
}

/** Genre d'une règle, d'après ses conditions : « Libellé et montant », « Libellé exact »… */
export function ruleKind(r: Pick<Rule, 'contains' | 'merchant' | 'mcc' | 'amount' | 'account'>): string {
  const parts = [
    r.merchant !== undefined ? 'libellé exact' : r.contains?.trim() ? 'libellé' : undefined,
    r.mcc !== undefined ? 'code marchand' : undefined,
    r.amount !== undefined ? 'montant' : undefined,
    r.account !== undefined ? 'compte' : undefined,
  ].filter((p): p is string => p !== undefined)
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} et ${parts.at(-1)}` : (parts[0] ?? 'sans condition')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Ordre d'affichage des genres de règles, des plus simples aux plus précis. */
const KIND_ORDER = [
  'Libellé',
  'Libellé exact',
  'Libellé et montant',
  'Libellé exact et montant',
  'Libellé et compte',
  'Libellé exact et compte',
  'Libellé, montant et compte',
  'Libellé exact, montant et compte',
  'Montant et compte',
  'Compte',
]

export interface RuleGroup {
  categoryId: string
  count: number
  kinds: { kind: string; rules: Rule[] }[]
}

/**
 * Règles rangées pour l'affichage : par catégorie cible (dans l'ordre des catégories), puis par
 * genre. L'affichage seul : l'ordre d'application est celui de `rulesInOrder`.
 */
export function groupRules(rules: Rule[], categories: Pick<Category, 'id'>[]): RuleGroup[] {
  const rank = (id: string) => {
    const i = categories.findIndex((c) => c.id === id)
    return i === -1 ? categories.length : i
  }
  const kindRank = (kind: string) => {
    const i = KIND_ORDER.indexOf(kind)
    return i === -1 ? KIND_ORDER.length : i
  }
  const byCategory = new Map<string, Map<string, Rule[]>>()
  for (const rule of rules) {
    const kinds = byCategory.get(rule.categoryId) ?? new Map<string, Rule[]>()
    byCategory.set(rule.categoryId, kinds)
    const kind = ruleKind(rule)
    kinds.set(kind, [...(kinds.get(kind) ?? []), rule])
  }
  return [...byCategory]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([categoryId, kinds]) => ({
      categoryId,
      count: [...kinds.values()].reduce((n, list) => n + list.length, 0),
      kinds: [...kinds]
        .sort(([a], [b]) => kindRank(a) - kindRank(b) || a.localeCompare(b))
        .map(([kind, list]) => ({ kind, rules: list })),
    }))
}

export interface Resolution {
  categoryId: string
  /** Poste prévu (dépense ou revenu prévu) auquel l'opération est rattachée, le cas échéant. */
  plannedId?: string
  /** D'où vient la catégorie ; `internal` : virement entre mes comptes (voir `reconcile`). */
  source: 'manual' | 'internal' | 'rule' | 'default'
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
 * Catégorie d'une opération : le choix manuel, sinon « Virement interne » pour un virement entre
 * mes comptes (hors livret), puis la règle la plus précise qui correspond (voir `rulesInOrder`), puis la
 * catégorie de repli. Le rattachement à une dépense prévue se résout à part.
 */
export function resolveCategory(t: Transaction, settings: Settings): Resolution {
  const usable = (id: string | undefined) => id !== undefined && settings.categories.some((c) => c.id === id)
  const plannedId = resolvePlanned(t, settings)
  const withPlanned = plannedId ? { plannedId } : {}

  const manual = settings.assignments[t.id]
  if (usable(manual)) return { categoryId: manual, ...withPlanned, source: 'manual' }
  // Le côté livret d'un virement reste de l'épargne : sa règle de compte le classe.
  if (t.flow === 'internal' && accountType(t, settings.accounts) !== 'savings' && usable(INTERNAL)) {
    return { categoryId: INTERNAL, source: 'internal' }
  }
  const rule = rulesInOrder(settings.rules).find((r) => usable(r.categoryId) && matchesRule(t, r))
  if (rule) return { categoryId: rule.categoryId, ...withPlanned, source: 'rule', ruleId: rule.id }
  return { categoryId: fallbackCategory(t, settings), ...withPlanned, source: 'default' }
}

/** Règle qui correspond à une opération, et ce qu'elle y fait. */
export interface RuleMatch {
  rule: Rule
  /** Elle donne la catégorie de l'opération. */
  category: boolean
  /** Elle rattache l'opération à une dépense prévue. */
  planned: boolean
}

/**
 * Toutes les règles qui correspondent à une opération, dans l'ordre où elles s'appliquent, avec
 * ce que chacune y fait : une seule donne la catégorie (sauf choix manuel ou virement interne),
 * une seule rattache à une dépense prévue (sauf rattachement manuel), les autres sont écartées.
 */
export function matchingRules(t: Transaction, settings: Settings): RuleMatch[] {
  const usable = (id: string) => settings.categories.some((c) => c.id === id)
  const known = (id: string | undefined) => plannedPoste(id, settings) !== undefined
  const ordered = rulesInOrder(settings.rules)
  const plannedRule =
    settings.plannedLinks[t.id] === undefined ? ordered.find((r) => known(r.plannedId) && matchesRule(t, r)) : undefined
  const { ruleId } = resolveCategory(t, settings)
  return ordered
    .filter((r) => (usable(r.categoryId) || r === plannedRule) && matchesRule(t, r))
    .map((rule) => ({ rule, category: rule.id === ruleId, planned: rule === plannedRule }))
}

/** Rattachement à un poste prévu, quel que soit le compte qui a payé. */
function resolvePlanned(t: Transaction, settings: Settings): string | undefined {
  const known = (id: string | undefined) => plannedPoste(id, settings) !== undefined
  const manual = settings.plannedLinks[t.id]
  if (manual !== undefined) return known(manual) ? manual : undefined
  return rulesInOrder(settings.rules).find((r) => known(r.plannedId) && matchesRule(t, r))?.plannedId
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

/** Nature enregistrée : `salary` est l'ancienne nature du salaire, devenu un revenu comme un autre. */
type SavedNature = CategoryNature | 'salary'

/**
 * Cibles enregistrées : d'avant les listes, elles n'en ont pas forcément ; d'avant les enveloppes
 * par budget, pas de rattachement des catégories.
 */
type SavedTargets = Omit<Targets, 'incomes' | 'envelopes' | 'goals' | 'parts' | 'defaultEnvelope'> &
  Partial<Pick<Targets, 'incomes' | 'envelopes' | 'goals' | 'parts' | 'defaultEnvelope'>>

/** Réglages tels qu'enregistrés, éventuellement dans un format plus ancien. */
export type SavedSettings = Omit<StoredSettings, 'categories' | 'targetHistory'> & {
  /** `part` : enveloppe de la catégorie, commune à tous les budgets avant les enveloppes par budget. */
  categories: (Omit<Category, 'nature'> & { nature?: SavedNature; part?: string })[]
  targetHistory: { from: string; targets: SavedTargets }[]
}

/**
 * Cibles enregistrées au format courant, chaque montant dans sa liste. Un budget sans liste de
 * revenus prévus ou d'objectifs les comptait tous : il les reçoit tous. Les cibles d'avant les
 * listes rejoignent la leur (salaire, Essentiel et Plaisir, investissement et épargne), puis
 * passent à zéro. Renvoie l'objet reçu quand rien ne change.
 */
function explicitTargets(
  saved: SavedTargets,
  lines: { incomes: string[]; envelopes: string[]; goals: string[] },
): Omit<Targets, 'parts' | 'defaultEnvelope'> & Pick<SavedTargets, 'parts' | 'defaultEnvelope'> {
  const legacy = {
    incomes: { salary: saved.salary },
    envelopes: { essential: saved.envelopeGroceries, pleasure: saved.envelope - saved.envelopeGroceries },
    goals: { dca: saved.dca, livret: saved.livretProvision },
  }
  const explicit = (kind: keyof typeof legacy, all: boolean) => {
    const own = saved[kind]
    const kept = Object.entries(legacy[kind]).filter(
      ([id, amount]) => amount !== 0 && lines[kind].includes(id) && !(own && has(own, id)),
    )
    if (own && kept.length === 0) return own
    const base = own ?? (all ? Object.fromEntries(lines[kind].map((id) => [id, 0])) : {})
    return { ...base, ...Object.fromEntries(kept) }
  }
  const incomes = explicit('incomes', true)
  const envelopes = explicit('envelopes', false)
  const goals = explicit('goals', true)
  const legacyZero = Object.values(legacy).every((list) => Object.values(list).every((amount) => amount === 0))
  if (incomes === saved.incomes && envelopes === saved.envelopes && goals === saved.goals && legacyZero) {
    return saved as Omit<Targets, 'parts' | 'defaultEnvelope'> & Pick<SavedTargets, 'parts' | 'defaultEnvelope'>
  }
  return { ...saved, salary: 0, envelope: 0, envelopeGroceries: 0, dca: 0, livretProvision: 0, incomes, envelopes, goals }
}

/**
 * Historique des cibles au format courant (`explicitTargets`). Un budget d'avant les enveloppes par
 * budget les avait toutes, ses catégories rattachées comme dans `legacyParts` : il reçoit toutes
 * les enveloppes (à zéro celles sans montant) et ce rattachement. Un budget sans enveloppe par
 * défaut reçoit celle de « Divers », sinon sa première.
 */
function explicitHistory(saved: SavedSettings, legacyParts: Record<string, string>): Settings['targetHistory'] {
  const lines = {
    incomes: incomesOf(saved).map((i) => i.id),
    envelopes: envelopesOf(saved).map((e) => e.id),
    goals: goalsOf(saved).map((g) => g.id),
  }
  const history = saved.targetHistory.map((h) => {
    const explicit = explicitTargets(h.targets, lines)
    if (explicit.parts !== undefined && explicit.defaultEnvelope !== undefined) {
      return explicit === h.targets ? (h as Settings['targetHistory'][number]) : { ...h, targets: explicit as Targets }
    }
    const envelopes =
      explicit.parts === undefined
        ? { ...Object.fromEntries(lines.envelopes.map((id) => [id, 0])), ...explicit.envelopes }
        : explicit.envelopes
    const parts = explicit.parts ?? legacyParts
    const fallback = parts[FALLBACK]
    const defaultEnvelope =
      explicit.defaultEnvelope ?? (fallback !== undefined && Object.hasOwn(envelopes, fallback) ? fallback : (Object.keys(envelopes)[0] ?? ''))
    return { ...h, targets: { ...explicit, envelopes, parts, defaultEnvelope } }
  })
  const changed = history.some((h, i) => h !== saved.targetHistory[i])
  return changed ? history : (saved.targetHistory as Settings['targetHistory'])
}

/** Nature des catégories enregistrées avant que les catégories en aient une. */
const LEGACY_NATURE: Record<string, SavedNature> = {
  [SALARY]: 'salary',
  [INTEREST]: 'income',
  [INVESTMENT]: 'savings',
  [SAVINGS]: 'savings',
  [INTERNAL]: 'internal',
  [OTHER_INCOME]: 'income',
}

/** Catégories comptées dans l'essentiel avant les enveloppes ; les autres allaient au plaisir. */
const LEGACY_ESSENTIAL = new Set(['daily', 'housing', 'transport', 'health', 'kids', 'taxes', 'finance'])

/**
 * Réglages enregistrés remis au format courant, sans rien perdre : règles d'enseignes retirées
 * de l'application, catégories indispensables manquantes rajoutées, enveloppes et revenus prévus
 * explicites (Essentiel et Plaisir, Salaire de référence), nature explicite pour chaque catégorie
 * d'avant les natures (l'ancienne nature « salaire » devient un revenu), plus aucune enveloppe ni
 * aucun rattachement à un poste prévu sur une catégorie : l'enveloppe se choisit dans chaque budget
 * (celle d'avant, sinon Essentiel ou Plaisir comme avant), et seules les règles et les choix
 * manuels rattachent une opération à une dépense ou un revenu prévu ; cibles au format courant
 * (`explicitHistory`). Renvoie l'objet reçu quand rien ne change.
 */
export function normalizeSettings(saved: SavedSettings): StoredSettings {
  const envelopes = envelopesOf(saved)
  const incomes = incomesOf(saved)
  const hasEnvelope = (id: string | undefined) => id !== undefined && envelopes.some((e) => e.id === id)
  const legacyEnvelope = (id: string) => {
    const part = LEGACY_ESSENTIAL.has(id) ? 'essential' : 'pleasure'
    return hasEnvelope(part) ? part : envelopes[0].id
  }

  let changed = false
  const legacyParts: Record<string, string> = {}
  const categories = saved.categories.map((c): Category => {
    const savedNature = c.nature ?? LEGACY_NATURE[c.id]
    const nature: CategoryNature | undefined = savedNature === 'salary' ? 'income' : savedNature
    const isExpense = nature === undefined || nature === 'expense'
    if (isExpense) legacyParts[c.id] = hasEnvelope(c.part) ? c.part! : legacyEnvelope(c.id)
    if (nature === c.nature && c.part === undefined && c.plannedId === undefined) return c as Category
    changed = true
    const { nature: _nature, part: _part, plannedId: _plannedId, ...rest } = c
    return { ...rest, ...(nature !== undefined ? { nature } : {}) }
  })
  const missing = missingRequiredCategories(categories)
  const rules = saved.rules.filter((rule) => !isRetiredRule(rule))
  const referenceIncome = referenceIncomeOf(saved)
  const targetHistory = explicitHistory(saved, legacyParts)
  const explicit =
    saved.envelopes?.length && saved.incomes !== undefined && saved.referenceIncome === referenceIncome
  if (
    !changed &&
    missing.length === 0 &&
    rules.length === saved.rules.length &&
    explicit &&
    targetHistory === saved.targetHistory
  ) {
    return saved as StoredSettings
  }
  return {
    ...saved,
    categories: [...categories, ...missing],
    rules,
    envelopes,
    incomes,
    targetHistory,
    ...(referenceIncome !== undefined ? { referenceIncome } : {}),
  }
}

/** Catégorie que reçoit la règle d'un compte d'épargne ou de placement. */
function accountCategory(type: Account['type'], categories: Category[]): string | undefined {
  const preferred = type === 'savings' ? SAVINGS : INVESTMENT
  if (categories.some((c) => c.id === preferred)) return preferred
  return categories.find((c) => c.nature === 'savings')?.id
}

/**
 * Règle « compte → Épargne » (livret) ou « compte → Investissement » (placement) de chaque compte
 * qui n'en a jamais reçu, en tête des règles. Une règle comme les autres, visible et supprimable :
 * un compte qui a reçu la sienne n'en reçoit plus, même si elle a été supprimée. `null` quand il
 * n'y a rien à faire.
 */
export function withAccountRules(
  settings: Pick<Settings, 'rules' | 'accountRules' | 'categories' | 'savingsGoals' | 'accounts'>,
): Pick<Settings, 'rules' | 'accountRules'> | null {
  const done = new Set(settings.accountRules ?? [])
  const pending = (settings.accounts ?? []).filter((a) => a.type !== 'current' && !done.has(a.id))
  if (pending.length === 0) return null
  const added: Rule[] = []
  for (const account of pending) {
    const categoryId = accountCategory(account.type, settings.categories)
    // Sans catégorie d'épargne, rien à créer ; le compte en recevra une si elle revient.
    if (categoryId === undefined) continue
    done.add(account.id)
    // Une règle sur ce seul compte, créée à la main, en tient lieu.
    const exists = settings.rules.some((r) => r.account === account.id && ruleSpecificity(r) === 1)
    // Elle rattache aussi à l'objectif d'épargne du compte, s'il en a un.
    const goal = goalOf(account.id, settings)
    if (!exists) added.push({ id: `account-${account.id}`, account: account.id, categoryId, ...(goal ? { plannedId: goal.id } : {}) })
  }
  if (done.size === (settings.accountRules ?? []).length) return null
  return { rules: [...added, ...settings.rules], accountRules: [...done] }
}
