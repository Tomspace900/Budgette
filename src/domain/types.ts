export type AccountId = 'bourso' | 'livretA' | 'tr' | 'pea' | 'ce'

export type TxKind =
  | 'card'
  | 'directDebit'
  | 'transfer'
  | 'withdrawal'
  | 'trade'
  | 'interest'
  | 'other'

/**
 * - internal : mouvement entre mes comptes, neutre pour la consommation
 * - self     : plus produit (virement à mon nom, désormais interne) ; gardé pour les données existantes
 * - external : flux réel avec un tiers
 */
export type Flow = 'internal' | 'self' | 'external'

export interface Transaction {
  id: string
  account: AccountId
  /** Date comptable (YYYY-MM-DD). */
  bookedOn: string
  /** Date réelle de l'opération : date d'achat pour une carte, sinon date comptable. */
  date: string
  /** Mois budgétaire (YYYY-MM). */
  budgetMonth: string
  /** Montant signé en centimes. */
  amount: number
  kind: TxKind
  flow: Flow
  /** Nom lisible du marchand ou du tiers. */
  label: string
  rawLabel: string
  /** Description longue (Trade Republic) ou motif du virement (Caisse d'Épargne). */
  note?: string
  isSalary: boolean
  bankCategory?: string
  bankParentCategory?: string
  /** Type d'opération brut (Trade Republic, Caisse d'Épargne). */
  bankType?: string
  /** Code marchand (Trade Republic). */
  mcc?: string
  /** Frais et taxes en centimes (Trade Republic). */
  fee?: number
  tax?: number
  counterpartyIban?: string
  counterpartyName?: string
  accountNumber?: string
  /** Identifiant de l'opération miroir sur l'autre compte. */
  pairedWith?: string
}

export interface BalanceCheck {
  checkedDays: number
  /** Jours où le solde comptable ne suit pas la somme des montants. */
  mismatches: string[]
}

export interface ParsedFile {
  bank: 'boursobank' | 'traderepublic' | 'caisseepargne'
  accounts: AccountId[]
  transactions: Transaction[]
  from: string
  to: string
  balanceCheck?: BalanceCheck
  /** Dernier solde comptable connu, en centimes, par compte. */
  closingBalances: Partial<Record<AccountId, number>>
}
