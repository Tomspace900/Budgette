import {
  cushionTarget,
  envelopeOf,
  envelopesOf,
  envelopeTarget,
  goalOf,
  goalsOf,
  goalTarget,
  incomeOf,
  incomesOf,
  incomeTarget,
  monthlyShare,
  natureOf,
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
    /** Une ligne par enveloppe, dans l'ordre des enveloppes. */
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
     * Ce qui doit encore passer ce mois-ci : le reste attendu de chaque dépense prévue mensuelle
     * (sa cible moins ce qui est passé, `started` dès une opération) et de chaque enveloppe.
     * Montants positifs, à débiter.
     */
    toCome: { id: string; name: string; amount: number; kind: 'planned' | 'envelope'; started: boolean }[]
    /** Revenus prévus attendus : ceux qui n'ont encore rien reçu ce mois-ci, à leur cible. */
    incomeToCome: { id: string; name: string; amount: number }[]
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
    /** Revenus prévus reçus (le salaire…). */
    expectedIncome: number
    /** Autres revenus : les catégories de revenu rattachées à aucun revenu prévu. */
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
    income += b.realSavings.expectedIncome + b.realSavings.otherIncome.total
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

  const envelopes = envelopesOf(settings)
  const incomes = incomesOf(settings)
  const byPlanned = new Map<string, Transaction[]>(settings.planned.map((p) => [p.id, []]))
  const byEnvelope = new Map<string, Transaction[]>(envelopes.map((e) => [e.id, []]))
  const byIncome = new Map<string, Transaction[]>(incomes.map((i) => [i.id, []]))
  const byCategory = new Map<string, Transaction[]>(settings.categories.map((c) => [c.id, []]))
  const otherIncome: Transaction[] = []
  const exceptional: Transaction[] = []
  const daily: Transaction[] = []

  // Seule la catégorie compte, quel que soit le compte qui a payé : un revenu (prévu ou autre),
  // de l'épargne ou un virement interne (neutres), sinon une dépense prévue (par une règle ou un
  // choix), une exceptionnelle ou l'enveloppe de sa catégorie.
  for (const t of inMonth) {
    const { plannedId, categoryId } = resolveCategory(t, settings)
    byCategory.get(categoryId)?.push(t)
    const nature = natureOf(categoryId, settings)
    if (nature === 'income') {
      const incomeId = incomeOf(categoryId, settings)
      ;(incomeId === undefined ? otherIncome : byIncome.get(incomeId)!).push(t)
    }
    if (nature !== 'expense') continue
    // Une dépense exceptionnelle garde sa catégorie ; elle sort seulement du budget du mois. La
    // part d'une lissée est une dépense comme une autre.
    if (exceptionalIds.has(t.id)) exceptional.push(t)
    else if (plannedId) byPlanned.get(plannedId)!.push(t)
    else {
      daily.push(t)
      byEnvelope.get(envelopeOf(categoryId, settings))!.push(t)
    }
  }
  const shares = inMonth.filter((t) => t.share !== undefined)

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
  const incomeLines = incomes.map((i): LineResult => {
    const list = byIncome.get(i.id)!
    return { id: i.id, name: i.name, group: 'income', target: incomeTarget(i.id, targets), actual: sum(list), transactions: list }
  })
  const plannedLines = settings.planned.map((p): LineResult => {
    const line = expense(p.id, p.name, monthlyShare(p, targets), byPlanned.get(p.id)!)
    if (p.period !== 'yearly') return line
    return { ...line, yearly: { annual: targets.planned[p.id] ?? 0 } }
  })
  const envelopeLines = envelopes.map((e) => expense(e.id, e.name, envelopeTarget(e.id, targets), byEnvelope.get(e.id)!))

  const lines: LineResult[] = [...incomeLines, ...plannedLines, ...envelopeLines, ...goalLines]

  // Marge = ce qui reste des revenus une fois les dépenses passées et l'épargne mise de côté.
  // L'épargne est comptée à sa cible : puiser dans un livret pour dépenser ne regonfle pas la
  // marge, la dépense se voit dans le budget quotidien.
  // Une dépense annuelle pèse sur la marge pour les parts du mois de ses paiements.
  const received = incomeLines.reduce((s, l) => s + l.actual, 0)
  const planned = plannedLines.reduce((s, l) => s + l.actual, 0)
  const spent = spentOf(daily)
  const savingsTarget = goalLines.reduce((s, l) => s + l.target, 0)
  const cushionLeft = received + sum(otherIncome) - planned - spent - savingsTarget

  // Reste attendu : la cible de chaque dépense prévue mensuelle et de chaque enveloppe, moins ce
  // qui est déjà passé. Une annuelle ne l'est jamais : ses paiements se lissent sur l'année.
  const remaining = (l: LineResult, kind: 'planned' | 'envelope') => ({
    id: l.id,
    name: l.name,
    amount: l.target - l.actual,
    kind,
    started: l.transactions.length > 0,
  })
  const toCome = [
    ...plannedLines.filter((l) => !l.yearly).map((l) => remaining(l, 'planned')),
    ...envelopeLines.map((l) => remaining(l, 'envelope')),
  ].filter((x) => x.amount > 0)
  // Un revenu prévu qui a reçu quelque chose ce mois-ci est arrivé, même d'un montant différent.
  const incomeToCome = incomeLines
    .filter((l) => l.transactions.length === 0 && l.target > 0)
    .map((l) => ({ id: l.id, name: l.name, amount: l.target }))
  const projected =
    cushionLeft + incomeToCome.reduce((s, x) => s + x.amount, 0) - toCome.reduce((s, x) => s + x.amount, 0)
  const dailyTarget = envelopeLines.reduce((s, l) => s + l.target, 0)

  return {
    month,
    isTransition: month < settings.startMonth,
    lines,
    envelope: {
      target: dailyTarget,
      spent,
      left: dailyTarget - spent,
      transactions: daily,
      parts: envelopeLines,
    },
    cushion: {
      target: cushionTarget(settings, targets),
      left: cushionLeft,
      toCome,
      incomeToCome,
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
    realSavings: realSavingsOf(received, otherIncome, planned + spent - sum(exceptional)),
    saveback: sum(inMonth.filter((t) => t.bankType?.includes('SAVEBACK'))),
  }
}

function realSavingsOf(expectedIncome: number, otherIncome: Transaction[], spent: number): MonthBudget['realSavings'] {
  const income = expectedIncome + sum(otherIncome)
  const net = income - spent
  return {
    expectedIncome,
    otherIncome: { total: sum(otherIncome), transactions: otherIncome },
    spent,
    net,
    rate: income > 0 ? net / income : null,
    year: null,
  }
}
