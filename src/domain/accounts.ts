import type { AccountId, Transaction } from './types'

/** `dot` : couleur de la banque, en point à droite d'une opération (rose BoursoBank, noir TR, rouge CE). */
export const ACCOUNTS: Record<AccountId, { name: string; short: string; dot: string }> = {
  bourso: { name: 'BoursoBank', short: 'Bourso', dot: 'bg-bourso' },
  livretA: { name: 'Livret A', short: 'Livret A', dot: 'bg-bourso' },
  tr: { name: 'Trade Republic', short: 'TR', dot: 'bg-foreground' },
  pea: { name: 'PEA', short: 'PEA', dot: 'bg-foreground' },
  ce: { name: "Caisse d'Épargne", short: 'CE', dot: 'bg-caisse-epargne' },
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
