import {
  cushionTarget,
  EXPECTED_INCOME,
  goalOf,
  goalsOf,
  goalTarget,
  monthlyShare,
  natureOf,
  partOf,
  resolveCategory,
  type Settings,
  targetsFor,
  transactionNature,
} from './settings'
import type { Transaction } from './types'

export interface LineResult {
  id: string
  name: string
  group: 'income' | 'expense' | 'savings'
  target: number
  /** Réalisé, exprimé dans le même sens que la cible (une dépense est positive). */
  actual: number
  transactions: Transaction[]
  /** Part de `actual` exceptionnelle, hors du mois (renseignée par catégorie). */
  exceptional?: number
  /**
   * Dépense prévue annuelle : `target` est sa part mensuelle (1/12), `actual` les parts du mois de
   * ses paiements, chacun lissé sur les douze mois qui suivent le sien.
   */
  yearly?: { annual: number }
}

export interface MonthBudget {
  month: string
  /** Mois antérieur au démarrage du suivi budgétaire. */
  isTransition: boolean
  lines: LineResult[]
  envelope: {
    target: number
    spent: number
    left: number
    /** Dépenses courantes, tous comptes : ni prévues, ni exceptionnelles. */
    transactions: Transaction[]
    /** Les deux parts du budget quotidien : l'essentiel, puis le plaisir. */
    parts: LineResult[]
  }
  /**
   * Marge du budget, tous comptes confondus : tous les revenus, moins les dépenses prévues et le
   * budget quotidien réels, moins les objectifs d'épargne comptés à leur cible. Le compte qui paie
   * n'y change rien.
   */
  cushion: {
    target: number
    left: number
    /**
     * Ce qui doit encore passer ce mois-ci : dépenses prévues sans aucune opération, reste du
     * budget quotidien. Montants positifs, à débiter.
     */
    toCome: { id: string; name: string; amount: number }[]
    /** Revenu prévu (le salaire) attendu mais pas encore arrivé (0 s'il est là). */
    salaryToCome: number
    /** Marge prévisible en fin de mois : la marge actuelle, une fois passé ce qui est attendu. */
    projected: number
    /**
     * Marge cumulée des mois précédents depuis le démarrage, ou null pendant le rodage. Celle du
     * mois s'y ajoute à l'affichage : réelle s'il est clos, prévisible s'il est en cours.
     */
    cumulative: number | null
  }
  /**
   * Dépenses réelles du mois par catégorie de dépense, tous comptes confondus, de la plus lourde
   * à la plus légère. Les dépenses exceptionnelles y comptent, signalées à part.
   */
  categories: LineResult[]
  exceptional: { total: number; transactions: Transaction[] }
  /** Parts du mois des dépenses lissées, déjà comptées dans leur ligne et leur catégorie. */
  smoothed: { total: number; transactions: Transaction[] }
  /**
   * Épargne réelle : tous les revenus moins toutes les dépenses, exceptionnelles comprises et
   * lissées pour leur part du mois. Les virements vers les livrets et les placements n'y figurent
   * pas : l'argent reste à soi.
   */
  realSavings: {
    /** Revenu prévu : le salaire. */
    salary: number
    /** Autres revenus : les catégories de revenu non rattachées au revenu prévu. */
    otherIncome: { total: number; transactions: Transaction[] }
    /** Dépenses prévues, budget quotidien (parts des lissées comprises) et exceptionnelles, en positif. */
    spent: number
    net: number
    /** Part des revenus épargnée, ou null sans revenu. */
    rate: number | null
    /**
     * Depuis janvier de la même année, mois affiché compris, avec les exceptionnelles de la
     * période ; renseigné par `computeMonth`.
     */
    year: {
      net: number
      rate: number | null
      exceptional: { total: number; transactions: Transaction[] }
    } | null
  }
  saveback: number
}

/** Identifiant de la ligne du budget quotidien. */
export const DAILY = 'envelope'

const sum = (xs: Transaction[]) => xs.reduce((s, t) => s + t.amount, 0)
/** Somme des débits exprimée en positif (sans produire de -0). */
const spentOf = (xs: Transaction[]) => 0 - sum(xs)

export function computeMonth(
  transactions: Transaction[],
  month: string,
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
): MonthBudget {
  const base = computeBase(transactions, month, settings, exceptionalIds)
  let cumulative: number | null = null
  if (month >= settings.startMonth) {
    // Le mois lui-même n'y entre pas : en cours, sa marge à ce jour compterait comme gagné un
    // budget quotidien pas encore dépensé.
    cumulative = 0
    const months = new Set(transactions.map((t) => t.budgetMonth))
    for (const m of [...months].sort()) {
      if (m < settings.startMonth || m >= month) continue
      cumulative += computeBase(transactions, m, settings, exceptionalIds).cushion.left
    }
  }
  // Épargne réelle de l'année : les mois de relevés de janvier au mois affiché.
  let income = 0
  let net = 0
  const exceptional: Transaction[] = []
  const months = [...new Set(transactions.map((t) => t.budgetMonth))].sort()
  for (const m of months) {
    if (m.slice(0, 4) !== month.slice(0, 4) || m > month) continue
    const b = m === month ? base : computeBase(transactions, m, settings, exceptionalIds)
    income += b.realSavings.salary + b.realSavings.otherIncome.total
    net += b.realSavings.net
    exceptional.push(...b.exceptional.transactions)
  }
  const year = {
    net,
    rate: income > 0 ? net / income : null,
    exceptional: { total: sum(exceptional), transactions: exceptional },
  }
  return { ...base, cushion: { ...base.cushion, cumulative }, realSavings: { ...base.realSavings, year } }
}

/**
 * Opérations du mois pour le budget. Une dépense lissée sur N mois y entre comme N petites
 * dépenses, une par mois à partir du sien : la première à sa date, les suivantes le 1er du mois.
 * Les parts sont arrondies de sorte que leur somme fasse le montant. Le paiement d'une dépense
 * prévue annuelle se lisse de lui-même sur douze mois. Une exceptionnelle ne se lisse pas.
 */
export function budgetTransactions(
  transactions: Transaction[],
  month: string,
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
): Transaction[] {
  const smoothing = smoothingMap(transactions, settings, exceptionalIds)
  const list: Transaction[] = []
  for (const t of transactions) {
    const n = smoothing.get(t.id)
    if (n === undefined) {
      if (t.budgetMonth === month) list.push(t)
      continue
    }
    const k = t.budgetMonth > month ? -1 : monthsBetween(t.budgetMonth, month)
    if (k >= 0 && k < n) list.push(shareOf(t, k, n, month))
  }
  return list
}

/** Un paiement de dépense prévue annuelle se lisse sur l'année qui commence à son mois. */
export const YEARLY_SMOOTHING = 12

/**
 * Nombre de mois du lissage d'une dépense : choisi sur l'opération, sinon douze pour un paiement
 * de dépense prévue annuelle ; undefined pour une dépense comptée d'un bloc.
 */
export function smoothingOf(t: Transaction, settings: Settings): number | undefined {
  const { categoryId, plannedId } = resolveCategory(t, settings)
  if (natureOf(categoryId, settings) !== 'expense') return undefined
  if (settings.smoothing[t.id] !== undefined) return settings.smoothing[t.id]
  const planned = plannedId ? settings.planned.find((p) => p.id === plannedId) : undefined
  return planned?.period === 'yearly' ? YEARLY_SMOOTHING : undefined
}

/** Lissage des dépenses par opération, recalculé quand les opérations ou les réglages changent. */
const smoothingCache = new WeakMap<
  Transaction[],
  { settings: Settings; exceptionalIds: ReadonlySet<string>; byId: Map<string, number> }
>()

function smoothingMap(
  transactions: Transaction[],
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
): Map<string, number> {
  const cached = smoothingCache.get(transactions)
  if (cached?.settings === settings && cached.exceptionalIds === exceptionalIds) return cached.byId
  const byId = new Map<string, number>()
  const anyYearly = settings.planned.some((p) => p.period === 'yearly')
  for (const t of transactions) {
    if (exceptionalIds.has(t.id) || (!anyYearly && settings.smoothing[t.id] === undefined)) continue
    const n = smoothingOf(t, settings)
    if (n !== undefined) byId.set(t.id, n)
  }
  smoothingCache.set(transactions, { settings, exceptionalIds, byId })
  return byId
}

/** Part `k` (de 0 à n - 1) d'une dépense lissée, au mois `month`. */
function shareOf(t: Transaction, k: number, n: number, month: string): Transaction {
  return {
    ...t,
    amount: Math.round((t.amount * (k + 1)) / n) - Math.round((t.amount * k) / n),
    date: k === 0 ? t.date : `${month}-01`,
    budgetMonth: month,
    share: { index: k + 1, count: n },
  }
}

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  return (ty - fy) * 12 + (tm - fm)
}

/**
 * Le mois seul, sans la marge cumulée (qui recalcule tous les mois depuis le démarrage) : pour
 * comparer des mois entre eux, où elle ne sert pas.
 */
export function computeBase(
  transactions: Transaction[],
  month: string,
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
): MonthBudget {
  const targets = targetsFor(settings, month)
  const inMonth = budgetTransactions(transactions, month, settings, exceptionalIds)

  const byPlanned = new Map<string, Transaction[]>(settings.planned.map((p) => [p.id, []]))
  const byCategory = new Map<string, Transaction[]>(settings.categories.map((c) => [c.id, []]))
  const expectedIncome = new Set(
    settings.categories.filter((c) => c.nature === 'income' && c.plannedId === EXPECTED_INCOME).map((c) => c.id),
  )
  const salary: Transaction[] = []
  const otherIncome: Transaction[] = []
  const exceptional: Transaction[] = []
  const daily: Transaction[] = []
  const categoryOf = new Map<Transaction, string>()

  // Seule la nature de la catégorie compte, quel que soit le compte qui a payé : un revenu (le
  // revenu prévu ou un autre), de l'épargne ou un virement interne (neutres), sinon une dépense
  // prévue, une exceptionnelle ou le budget quotidien.
  for (const t of inMonth) {
    const { plannedId, categoryId } = resolveCategory(t, settings)
    byCategory.get(categoryId)?.push(t)
    categoryOf.set(t, categoryId)
    const nature = natureOf(categoryId, settings)
    if (nature === 'income') (expectedIncome.has(categoryId) ? salary : otherIncome).push(t)
    if (nature !== 'expense') continue
    // Une dépense exceptionnelle garde sa catégorie ; elle sort seulement du budget du mois. La
    // part d'une lissée est une dépense comme une autre.
    if (exceptionalIds.has(t.id)) exceptional.push(t)
    else if (plannedId) byPlanned.get(plannedId)!.push(t)
    else daily.push(t)
  }
  const shares = inMonth.filter((t) => t.share !== undefined)
  const essential = daily.filter((t) => partOf(categoryOf.get(t)!, settings) === 'essential')
  const isEssential = new Set(essential)
  const pleasure = daily.filter((t) => !isEssential.has(t))

  // Objectifs d'épargne : ce qui est entré sur les livrets (hors intérêts, un autre revenu), ou
  // ce qui a été investi sur les placements (achats nets, frais compris). Un déplacement d'un
  // objectif à l'autre se lit en moins sur l'un, en plus sur l'autre.
  const goalLines = goalsOf(settings).map((goal): LineResult => {
    const list = inMonth.filter(
      (t) =>
        goalOf(t.account, settings)?.id === goal.id &&
        (goal.type === 'investment' ? t.kind === 'trade' : transactionNature(t, settings) !== 'income'),
    )
    const actual = goal.type === 'investment' ? list.reduce((s, t) => s - t.amount - (t.fee ?? 0), 0) : sum(list)
    return { id: goal.id, name: goal.name, group: 'savings', target: goalTarget(goal.id, targets), actual, transactions: list }
  })

  const expense = (id: string, name: string, target: number, list: Transaction[]): LineResult => ({
    id,
    name,
    group: 'expense',
    target,
    actual: spentOf(list),
    transactions: list,
  })
  const plannedLines = settings.planned.map((p): LineResult => {
    const line = expense(p.id, p.name, monthlyShare(p, targets), byPlanned.get(p.id)!)
    if (p.period !== 'yearly') return line
    return { ...line, yearly: { annual: targets.planned[p.id] ?? 0 } }
  })

  const lines: LineResult[] = [
    { id: 'salary', name: 'Salaire', group: 'income', target: targets.salary, actual: sum(salary), transactions: salary },
    ...plannedLines,
    expense(DAILY, 'Budget quotidien', targets.envelope, daily),
    ...goalLines,
  ]

  // Marge = ce qui reste des revenus une fois les dépenses passées et l'épargne mise de côté.
  // L'épargne est comptée à sa cible : puiser dans un livret pour dépenser ne regonfle pas la
  // marge, la dépense se voit dans le budget quotidien.
  // Une dépense annuelle pèse sur la marge pour les parts du mois de ses paiements.
  const planned = plannedLines.reduce((s, l) => s + l.actual, 0)
  const spent = spentOf(daily)
  const savingsTarget = goalLines.reduce((s, l) => s + l.target, 0)
  const cushionLeft = sum(salary) + sum(otherIncome) - planned - spent - savingsTarget

  // Une dépense prévue qui a déjà une opération ce mois-ci est passée, même si son montant
  // diffère un peu : seules celles qui n'ont rien vu passer restent attendues. Une annuelle ne
  // l'est jamais : ses paiements se lissent sur l'année.
  const toCome = plannedLines
    .filter((l) => !l.yearly && l.transactions.length === 0 && l.target > 0)
    .map((l) => ({ id: l.id, name: l.name, amount: l.target }))
  if (targets.envelope > spent) toCome.push({ id: DAILY, name: 'Budget quotidien', amount: targets.envelope - spent })
  const salaryToCome = salary.length === 0 ? targets.salary : 0
  const projected = cushionLeft + salaryToCome - toCome.reduce((s, x) => s + x.amount, 0)

  return {
    month,
    isTransition: month < settings.startMonth,
    lines,
    envelope: {
      target: targets.envelope,
      spent,
      left: targets.envelope - spent,
      transactions: daily,
      parts: [
        expense('essential', 'Essentiel', targets.envelopeGroceries, essential),
        expense('pleasure', 'Plaisir', targets.envelope - targets.envelopeGroceries, pleasure),
      ],
    },
    cushion: {
      target: cushionTarget(settings, targets),
      left: cushionLeft,
      toCome,
      salaryToCome,
      projected,
      cumulative: null,
    },
    categories: settings.categories
      .filter((c) => natureOf(c.id, settings) === 'expense')
      .map((c): LineResult => {
        const list = byCategory.get(c.id)!
        const outside = list.filter((t) => exceptionalIds.has(t.id))
        return { ...expense(c.id, c.name, 0, list), exceptional: spentOf(outside) }
      })
      .filter((c) => c.transactions.length > 0)
      .sort((a, b) => b.actual - a.actual),
    exceptional: { total: sum(exceptional), transactions: exceptional },
    smoothed: { total: sum(shares), transactions: shares },
    realSavings: realSavingsOf(sum(salary), otherIncome, planned + spent - sum(exceptional)),
    saveback: sum(inMonth.filter((t) => t.bankType?.includes('SAVEBACK'))),
  }
}

function realSavingsOf(salary: number, otherIncome: Transaction[], spent: number): MonthBudget['realSavings'] {
  const income = salary + sum(otherIncome)
  const net = income - spent
  return {
    salary,
    otherIncome: { total: sum(otherIncome), transactions: otherIncome },
    spent,
    net,
    rate: income > 0 ? net / income : null,
    year: null,
  }
}
