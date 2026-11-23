import type { LineResult, MonthBudget } from './budget'
import { type CategoryIcon, categoryColor, categoryStyle } from './categoryStyle'
import type { Settings } from './settings'
import type { Transaction } from './types'

export type SankeyMode = 'posts' | 'categories'

export interface SankeyNode {
  id: string
  label: string
  /** Montant strictement positif en centimes. */
  amount: number
  /** Couleur CSS (token `--cat-*`, `--gain`, `--loss`, `--warn`). */
  color: string
  /** Icône Lucide associée au nœud (catégorie ou rôle). */
  icon?: CategoryIcon
  /** Identifiant de catégorie pour synchroniser le survol avec la liste des catégories. */
  categoryId?: string
  /** Opérations sous-jacentes pour l'ouverture du détail (vide pour Épargne réelle / Déficit). */
  transactions: Transaction[]
}

export interface SankeyGraph {
  mode: SankeyMode
  /** Volume total traversant le pivot central (exactement égal à la somme des entrées et des sorties). */
  total: number
  inputs: SankeyNode[]
  outputs: SankeyNode[]
}

/** Au-delà de ce nombre de catégories de dépense, les suivantes sont regroupées sous « Autres catégories ». */
const MAX_CATEGORIES = 6
/** Au-delà de ce nombre de dépenses prévues actives, elles sont regroupées sous « Dépenses prévues ». */
const MAX_DETAILED_PLANNED = 3

const PLANNED_COLORS = ['var(--cat-blue)', 'var(--cat-violet)', 'var(--cat-magenta)'] as const
export const ENVELOPE_COLORS = [
  'var(--cat-blue)',
  'var(--cat-orange)',
  'var(--cat-aqua)',
  'var(--cat-violet)',
  'var(--cat-yellow)',
] as const

/**
 * Construit le graphe des flux du mois (Entrées → Ressources → Sorties) à partir d'un `MonthBudget`.
 * Garantit l'invariant strict `sum(inputs) === total === sum(outputs)` au centime près, avec tous
 * les flux strictement positifs. Retourne `null` quand le mois n'a aucun flux.
 */
export function buildMonthSankey(
  budget: MonthBudget,
  settings: Pick<Settings, 'categories'>,
  mode: SankeyMode = 'posts',
): SankeyGraph | null {
  const inputs: SankeyNode[] = []
  const outputs: SankeyNode[] = []
  const refundTxs: Transaction[] = []
  let refundAmount = 0

  const addRefund = (amount: number, transactions: Transaction[]) => {
    refundAmount += amount
    refundTxs.push(...transactions)
  }

  // --- Entrées de revenus (identiques dans les deux modes) ---
  const incomeLines = budget.lines
    .filter((l) => l.group === 'income' && l.actual !== 0)
    .sort((a, b) => b.actual - a.actual)

  for (const line of incomeLines) {
    if (line.actual > 0) {
      inputs.push({
        id: `in:${line.id}`,
        label: line.name,
        amount: line.actual,
        color: 'var(--gain)',
        icon: 'Banknote',
        transactions: line.transactions,
      })
    } else {
      outputs.push({
        id: `out:income-adj:${line.id}`,
        label: line.name,
        amount: -line.actual,
        color: 'var(--loss)',
        icon: 'Banknote',
        transactions: line.transactions,
      })
    }
  }

  const otherIncome = budget.realSavings.otherIncome
  if (otherIncome.total > 0) {
    inputs.push({
      id: 'in:other-income',
      label: 'Autres revenus',
      amount: otherIncome.total,
      color: 'var(--cat-aqua)',
      icon: 'Banknote',
      transactions: otherIncome.transactions,
    })
  } else if (otherIncome.total < 0) {
    outputs.push({
      id: 'out:other-income-adj',
      label: 'Autres revenus',
      amount: -otherIncome.total,
      color: 'var(--loss)',
      icon: 'Banknote',
      transactions: otherIncome.transactions,
    })
  }

  // --- Sorties de dépenses (selon le mode) ---
  if (mode === 'posts') {
    collectPostExpenses(budget, outputs, addRefund)
  } else {
    collectCategoryExpenses(budget, settings, outputs, addRefund)
  }

  if (refundAmount > 0) {
    inputs.push({
      id: 'in:refunds',
      label: 'Remboursements',
      amount: refundAmount,
      color: 'var(--cat-blue)',
      icon: 'ArrowLeftRight',
      transactions: refundTxs,
    })
  }

  // --- Solde : Épargne réelle en sortie ou Déficit en entrée ---
  const net = budget.realSavings.net
  if (net > 0) {
    outputs.push({
      id: 'out:real-savings',
      label: 'Épargne réelle',
      amount: net,
      color: 'var(--gain)',
      icon: 'PiggyBank',
      transactions: [],
    })
  } else if (net < 0) {
    inputs.push({
      id: 'in:deficit',
      label: 'Déficit',
      amount: -net,
      color: 'var(--loss)',
      transactions: [],
    })
  }

  const total = inputs.reduce((s, n) => s + n.amount, 0)
  if (total <= 0) return null

  return { mode, total, inputs, outputs }
}

function collectPostExpenses(
  budget: MonthBudget,
  outputs: SankeyNode[],
  addRefund: (amount: number, transactions: Transaction[]) => void,
) {
  const envelopeIds = new Set(budget.envelope.parts.map((p) => p.id))
  const plannedLines = budget.lines.filter((l) => l.group === 'expense' && !envelopeIds.has(l.id))

  const posPlanned: LineResult[] = []
  for (const line of plannedLines) {
    if (line.actual > 0) posPlanned.push(line)
    else if (line.actual < 0) addRefund(-line.actual, line.transactions)
  }
  posPlanned.sort((a, b) => b.actual - a.actual)

  if (posPlanned.length > 0 && posPlanned.length <= MAX_DETAILED_PLANNED) {
    posPlanned.forEach((line, i) => {
      outputs.push({
        id: `out:planned:${line.id}`,
        label: line.name,
        amount: line.actual,
        color: PLANNED_COLORS[i % PLANNED_COLORS.length],
        transactions: line.transactions,
      })
    })
  } else if (posPlanned.length > MAX_DETAILED_PLANNED) {
    outputs.push({
      id: 'out:planned',
      label: 'Dépenses prévues',
      amount: posPlanned.reduce((s, l) => s + l.actual, 0),
      color: PLANNED_COLORS[0],
      transactions: posPlanned.flatMap((l) => l.transactions),
    })
  }

  // Enveloppes du budget quotidien (avec repli si le mois n'a pas d'enveloppes définies).
  let partsSum = 0
  budget.envelope.parts.forEach((part, i) => {
    partsSum += part.actual
    if (part.actual > 0) {
      outputs.push({
        id: `out:env:${part.id}`,
        label: part.name,
        amount: part.actual,
        color: ENVELOPE_COLORS[i % ENVELOPE_COLORS.length],
        transactions: part.transactions,
      })
    } else if (part.actual < 0) {
      addRefund(-part.actual, part.transactions)
    }
  })

  const unattached = budget.envelope.spent - partsSum
  if (unattached !== 0) {
    const inParts = new Set(budget.envelope.parts.flatMap((p) => p.transactions))
    const unattachedTxs = budget.envelope.transactions.filter((t) => !inParts.has(t))
    if (unattached > 0) {
      outputs.push({
        id: 'out:daily',
        label: 'Dépenses courantes',
        amount: unattached,
        color: ENVELOPE_COLORS[0],
        transactions: unattachedTxs,
      })
    } else {
      addRefund(-unattached, unattachedTxs)
    }
  }

  // Exceptionnelles : `budget.exceptional.total` est signé (négatif pour une dépense).
  const excSpent = 0 - budget.exceptional.total
  if (excSpent > 0) {
    outputs.push({
      id: 'out:exceptional',
      label: 'Exceptionnelles',
      amount: excSpent,
      color: 'var(--warn)',
      icon: 'Tag',
      transactions: budget.exceptional.transactions,
    })
  } else if (excSpent < 0) {
    addRefund(-excSpent, budget.exceptional.transactions)
  }
}

function collectCategoryExpenses(
  budget: MonthBudget,
  settings: Pick<Settings, 'categories'>,
  outputs: SankeyNode[],
  addRefund: (amount: number, transactions: Transaction[]) => void,
) {
  const categoryById = new Map(settings.categories.map((c) => [c.id, c]))
  const pos: LineResult[] = []
  let categoriesSum = 0

  for (const cat of budget.categories) {
    categoriesSum += cat.actual
    if (cat.actual > 0) pos.push(cat)
    else if (cat.actual < 0) addRefund(-cat.actual, cat.transactions)
  }

  const top = pos.slice(0, MAX_CATEGORIES)
  for (const cat of top) {
    const style = categoryStyle(categoryById.get(cat.id))
    outputs.push({
      id: `out:cat:${cat.id}`,
      label: cat.name,
      amount: cat.actual,
      color: categoryColor(style.color),
      icon: style.icon,
      categoryId: cat.id,
      transactions: cat.transactions,
    })
  }

  const rest = pos.slice(MAX_CATEGORIES)
  const residual = budget.realSavings.spent - categoriesSum
  let otherAmount = rest.reduce((s, c) => s + c.actual, 0)
  const otherTxs = rest.flatMap((c) => c.transactions)

  if (residual > 0) otherAmount += residual
  else if (residual < 0) addRefund(-residual, [])

  if (otherAmount > 0) {
    outputs.push({
      id: 'out:cat:other',
      label: 'Autres catégories',
      amount: otherAmount,
      color: 'var(--cat-gray)',
      icon: 'Tag',
      transactions: otherTxs,
    })
  }
}
