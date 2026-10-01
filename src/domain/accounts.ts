import type { AccountId, Transaction } from './types'

export const ACCOUNTS: Record<AccountId, { name: string; short: string }> = {
  bourso: { name: 'BoursoBank', short: 'Bourso' },
  livretA: { name: 'Livret A', short: 'Livret A' },
  tr: { name: 'Trade Republic', short: 'TR' },
  pea: { name: 'PEA', short: 'PEA' },
}

/** Nature d'une opération, telle qu'affichée. */
export const KIND_LABEL: Record<Transaction['kind'], string> = {
  card: 'Carte',
  directDebit: 'Prélèvement',
  transfer: 'Virement',
  withdrawal: 'Retrait',
  trade: 'Ordre',
  interest: 'Intérêts',
  other: 'Autre',
}
