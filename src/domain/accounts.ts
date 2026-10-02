import type { AccountId, Transaction } from './types'

/** `ring` : couleur de la banque autour de l'icône d'une opération (rose BoursoBank, noir TR). */
export const ACCOUNTS: Record<AccountId, { name: string; short: string; ring: string }> = {
  bourso: { name: 'BoursoBank', short: 'Bourso', ring: 'ring-bourso' },
  livretA: { name: 'Livret A', short: 'Livret A', ring: 'ring-bourso' },
  tr: { name: 'Trade Republic', short: 'TR', ring: 'ring-foreground' },
  pea: { name: 'PEA', short: 'PEA', ring: 'ring-foreground' },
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
