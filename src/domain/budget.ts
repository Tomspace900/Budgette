import { categoryKind, cushionTarget, GROCERIES, isClassifiable, resolveCategory, type Settings, targetsFor } from './settings'
import type { Transaction } from './types'

export interface LineResult {
  id: string
  name: string
  group: 'income' | 'expense' | 'savings'
  target: number
  /** Réalisé, exprimé dans le même sens que la cible (une dépense est positive). */
  actual: number
  transactions: Transaction[]
  /** Part de `actual` marquée exceptionnelle (renseignée pour les totaux par catégorie). */
  exceptional?: number
}

export interface Tranche {
  label: string
  month: string
  amount: number
  done: boolean
}

export interface MonthBudget {
  month: string
  /** Mois antérieur au démarrage du fonctionnement à trois comptes. */
  isTransition: boolean
  lines: LineResult[]
  envelope: {
    target: number
    spent: number
    left: number
    transactions: Transaction[]
    /** Les deux budgets de la carte : courses, puis tout le reste. */
    parts: LineResult[]
  }
  cushion: {
    target: number
    left: number
    /** Débits et crédits du compte courant hors dépenses prévues, hors exceptionnels. */
    unplanned: Transaction[]
    unplannedNet: number
    /**
     * Ce qui doit encore passer sur le compte courant ce mois-ci : dépenses prévues sans aucune
     * opération, virement vers Trade Republic pas encore fait. Montants positifs, à débiter.
     */
    toCome: { id: string; name: string; amount: number }[]
    /** Salaire attendu mais pas encore arrivé (0 s'il est là). */
    salaryToCome: number
    /** Marge prévisible en fin de mois : la marge actuelle, une fois passé ce qui est attendu. */
    projected: number
    /** Marge cumulée depuis le démarrage, ou null pendant le rodage. */
    cumulative: number | null
  }
  /**
   * Dépenses réelles du mois par catégorie de dépense, tous comptes confondus, de la plus lourde
   * à la plus légère. Les dépenses exceptionnelles y comptent, signalées à part.
   */
  categories: LineResult[]
  exceptional: { total: number; transactions: Transaction[] }
  livret: { net: number; target: number }
  saveback: number
  tranches: Tranche[]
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
    cumulative = 0
    const months = new Set(transactions.map((t) => t.budgetMonth))
    for (const m of [...months].sort()) {
      if (m < settings.startMonth || m > month) continue
      cumulative +=
        m === month
          ? base.cushion.left
          : computeBase(transactions, m, settings, exceptionalIds).cushion.left
    }
  }
  return { ...base, cushion: { ...base.cushion, cumulative } }
}

function computeBase(
  transactions: Transaction[],
  month: string,
  settings: Settings,
  exceptionalIds: ReadonlySet<string>,
): MonthBudget {
  const targets = targetsFor(settings, month)
  const inMonth = transactions.filter((t) => t.budgetMonth === month)
  const bourso = inMonth.filter((t) => t.account === 'bourso')

  // La tranche Livret A → PEA ne fait que transiter par le compte courant.
  const trancheIn = bourso.filter((t) => t.rawLabel === 'VIR PEA' && t.amount > 0)
  const isTrancheOut = (t: Transaction) =>
    trancheIn.some((i) => i.amount === -t.amount && i.bookedOn === t.bookedOn)

  const byPlanned = new Map<string, Transaction[]>(settings.planned.map((p) => [p.id, []]))
  const byCategory = new Map<string, Transaction[]>(settings.categories.map((c) => [c.id, []]))
  const salary: Transaction[] = []
  const toTradeRepublic: Transaction[] = []
  const unplanned: Transaction[] = []
  const exceptional: Transaction[] = []

  for (const t of bourso) {
    if (t.flow === 'internal') {
      // Seuls les virements vers Trade Republic sortent de la marge ; les
      // mouvements avec le Livret A sont suivis à part.
      if (t.pairedWith?.startsWith('tr:') && !isTrancheOut(t)) toTradeRepublic.push(t)
    } else if (t.isSalary) salary.push(t)
    else {
      // Une dépense exceptionnelle garde sa catégorie ; elle sort seulement du budget du mois.
      const { plannedId, categoryId } = resolveCategory(t, settings)
      byCategory.get(categoryId)!.push(t)
      if (exceptionalIds.has(t.id)) exceptional.push(t)
      else if (plannedId) byPlanned.get(plannedId)!.push(t)
      else unplanned.push(t)
    }
  }

  const tr = inMonth.filter((t) => t.account === 'tr')
  const card = tr.filter((t) => t.kind === 'card')
  const groceries: Transaction[] = []
  for (const t of card) {
    const { categoryId } = resolveCategory(t, settings)
    byCategory.get(categoryId)!.push(t)
    if (categoryId === GROCERIES) groceries.push(t)
  }
  // Hors carte, une opération Trade Republic à classer (virement d'un tiers…) compte dans sa
  // catégorie, sans toucher à l'enveloppe.
  for (const t of tr.filter((x) => x.kind !== 'card' && isClassifiable(x))) {
    byCategory.get(resolveCategory(t, settings).categoryId)!.push(t)
  }
  const others = card.filter((t) => !groceries.includes(t))

  const trades = inMonth.filter((t) => t.account === 'pea' && t.kind === 'trade')
  const plan = trades.filter((t) => t.note?.startsWith('Savings plan'))
  const livret = inMonth.filter((t) => t.account === 'livretA' && t.rawLabel !== 'VIR PEA')

  const expense = (id: string, name: string, target: number, list: Transaction[]): LineResult => ({
    id,
    name,
    group: 'expense',
    target,
    actual: spentOf(list),
    transactions: list,
  })
  const plannedLines = settings.planned.map((p) =>
    expense(p.id, p.name, targets.planned[p.id] ?? 0, byPlanned.get(p.id)!),
  )

  const lines: LineResult[] = [
    { id: 'salary', name: 'Salaire', group: 'income', target: targets.salary, actual: sum(salary), transactions: salary },
    ...plannedLines,
    expense('envelope', 'Budget carte', targets.envelope, card),
    { id: 'dca', name: 'Investissement (PEA)', group: 'savings', target: targets.dca, actual: spentOf(plan), transactions: plan },
    { id: 'livret', name: 'Épargne Livret A', group: 'savings', target: targets.livretProvision, actual: sum(livret), transactions: livret },
  ]

  // Marge = ce qui reste sur BoursoBank une fois tout le planifié et l'imprévu passés.
  // La provision Livret A est comptée à sa cible : puiser dans le livret ne regonfle pas la marge.
  const planned = plannedLines.reduce((s, l) => s + l.actual, 0)
  const cushionLeft =
    sum(salary) - planned + sum(toTradeRepublic) - targets.livretProvision + sum(unplanned)

  // Une dépense prévue qui a déjà une opération ce mois-ci est passée, même si son montant
  // diffère un peu : seules celles qui n'ont rien vu passer restent attendues.
  const toCome = plannedLines
    .filter((l) => l.transactions.length === 0 && l.target > 0)
    .map((l) => ({ id: l.id, name: l.name, amount: l.target }))
  if (toTradeRepublic.length === 0 && targets.envelope + targets.dca > 0) {
    toCome.push({ id: 'toTradeRepublic', name: 'Virement vers Trade Republic', amount: targets.envelope + targets.dca })
  }
  const salaryToCome = salary.length === 0 ? targets.salary : 0
  const projected = cushionLeft + salaryToCome - toCome.reduce((s, x) => s + x.amount, 0)

  const spent = spentOf(card)
  return {
    month,
    isTransition: month < settings.startMonth,
    lines,
    envelope: {
      target: targets.envelope,
      spent,
      left: targets.envelope - spent,
      transactions: card,
      parts: [
        expense('groceries', 'Courses', targets.envelopeGroceries, groceries),
        expense('others', 'Hors courses', targets.envelope - targets.envelopeGroceries, others),
      ],
    },
    cushion: {
      target: cushionTarget(settings, targets),
      left: cushionLeft,
      unplanned,
      unplannedNet: sum(unplanned),
      toCome,
      salaryToCome,
      projected,
      cumulative: null,
    },
    categories: settings.categories
      .filter((c) => categoryKind(c.id) === 'expense')
      .map((c): LineResult => {
        const list = byCategory.get(c.id)!
        return { ...expense(c.id, c.name, 0, list), exceptional: spentOf(list.filter((t) => exceptionalIds.has(t.id))) }
      })
      .filter((c) => c.transactions.length > 0)
      .sort((a, b) => b.actual - a.actual),
    exceptional: { total: sum(exceptional), transactions: exceptional },
    livret: { net: sum(livret), target: targets.livretProvision },
    saveback: sum(tr.filter((t) => t.bankType?.includes('SAVEBACK'))),
    tranches: tranches(transactions, settings),
  }
}

/** Une tranche est faite quand le PEA a reçu un achat hors plan d'épargne de ce montant dans le mois. */
function tranches(transactions: Transaction[], settings: Settings): Tranche[] {
  return settings.tranches.months.map((month, i) => {
    const bought = transactions
      .filter(
        (t) =>
          t.account === 'pea' &&
          t.kind === 'trade' &&
          t.budgetMonth === month &&
          !t.note?.startsWith('Savings plan'),
      )
      .reduce((s, t) => s - t.amount - (t.fee ?? 0), 0)
    return {
      label: `T${i + 1}`,
      month,
      amount: settings.tranches.amount,
      done: bought >= settings.tranches.amount * 0.95,
    }
  })
}
