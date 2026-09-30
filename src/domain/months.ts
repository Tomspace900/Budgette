import type { Transaction } from './types'

export function monthsOf(transactions: Transaction[]): string[] {
  return [...new Set(transactions.map((t) => t.budgetMonth))].sort()
}
