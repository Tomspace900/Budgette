import type { Account } from './accounts'

/**
 * Identifiant d'un compte (voir `accounts.ts`). Ceux des premiers imports (`bourso`, `livretA`,
 * `tr`, `pea`, `ce`) sont gardés ; un compte découvert depuis porte sa banque en préfixe.
 */
export type AccountId = string

export type Bank = 'boursobank' | 'traderepublic' | 'caisseepargne'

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
 * - self     : plus produit (un virement à mon nom est interne) ; gardé pour les données existantes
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
  /** Salaire selon la banque (BoursoBank) : une indication, sans effet sur la catégorie ni le budget. */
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
  /**
   * Libellé choisi (à la main ou proposé par Gemini), affiché à la place de `label` ; jamais
   * enregistré avec le relevé : il vient des annotations. Les règles lisent toujours `label`.
   */
  customLabel?: string
  /** Ce qu'est l'opération, en quelques mots (« salle d'escalade ») ; vient des annotations. */
  description?: string
  /**
   * Part d'une dépense lissée, créée par le budget pour un de ses mois (jamais enregistrée) : son
   * rang, de 1 à N, et le nombre de parts. Elle garde l'identifiant de l'opération.
   */
  share?: { index: number; count: number }
}

export interface BalanceCheck {
  checkedDays: number
  /** Jours où le solde comptable ne suit pas la somme des montants. */
  mismatches: string[]
}

export interface ParsedFile {
  bank: Bank
  /** Comptes lus, avec un identifiant provisoire et un type deviné, à rapprocher des comptes connus. */
  accounts: Account[]
  transactions: Transaction[]
  from: string
  to: string
  balanceCheck?: BalanceCheck
  /** Dernier solde comptable connu, en centimes, par compte. */
  closingBalances: Record<AccountId, number>
}
