import type { AccountId, Bank, ParsedFile, Transaction } from './types'

/**
 * - current    : compte courant (ou compte espèces) : les dépenses et les revenus y passent
 * - savings    : livret d'épargne (Livret A, LDDS, LEP…), qui n'échange qu'avec un compte du
 *                titulaire
 * - investment : placement (PEA, compte-titres) : les achats y sont de l'investissement
 */
export type AccountType = 'current' | 'savings' | 'investment'

/**
 * Compte déclaré dans les réglages. Seul son type compte dans les calculs ; sa banque et son numéro
 * rattachent les lignes d'un relevé, le reste sert à l'affichage.
 */
export interface Account {
  id: AccountId
  bank: Bank
  type: AccountType
  name: string
  /** Numéro tel que l'export le donne ; absent pour un compte que son relevé ne numérote pas (Trade Republic). */
  number?: string
  /** Objectif d'épargne choisi (compte d'épargne ou de placement) ; absent, le premier de son type. */
  goal?: string
}

export const BANK_NAME: Record<Bank, string> = {
  boursobank: 'BoursoBank',
  traderepublic: 'Trade Republic',
  caisseepargne: "Caisse d'Épargne",
}

/** Couleur de la banque, en point à droite d'une opération (rose BoursoBank, noir TR, rouge CE). */
export const BANK_DOT: Record<Bank, string> = {
  boursobank: 'bg-bourso',
  traderepublic: 'bg-foreground',
  caisseepargne: 'bg-caisse-epargne',
}

/** Même couleur, pour l'icône d'un compte. */
export const BANK_TEXT: Record<Bank, string> = {
  boursobank: 'text-bourso',
  traderepublic: 'text-foreground',
  caisseepargne: 'text-caisse-epargne',
}

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  current: 'Compte courant',
  savings: 'Épargne',
  investment: 'Placement',
}

/**
 * Compte d'un identifiant, parmi les comptes déclarés. Un identifiant inconnu (compte retiré des
 * réglages) donne un compte courant à son nom, pour que l'affichage et les calculs tiennent.
 */
export function accountOf(id: AccountId, accounts: readonly Account[] = []): Account {
  return accounts.find((a) => a.id === id) ?? { id, bank: 'boursobank', type: 'current', name: id }
}

/** Type du compte d'une opération. */
export function accountType(t: Pick<Transaction, 'account'>, accounts: readonly Account[] = []): AccountType {
  return accountOf(t.account, accounts).type
}

/**
 * Compte tel qu'un relevé le désigne. `key` le désigne dans le relevé lu (opérations, soldes)
 * jusqu'au rattachement à un compte déclaré.
 */
export interface StatementAccount {
  key: string
  bank: Bank
  /** Numéro que le relevé donne (colonne BoursoBank, nom du fichier Caisse d'Épargne). */
  number?: string
  /** Type que le format donne : Trade Republic distingue le compte espèces du PEA. */
  type?: AccountType
  /** Libellé du compte dans le relevé (BoursoBank). */
  name?: string
}

/** Numéro comparable : sans espaces ni séparateurs, en majuscules. */
export function normalizeNumber(number: string): string {
  return number.replace(/[\s.-]/g, '').toUpperCase()
}

/**
 * Compte déclaré d'un compte de relevé : même banque et même numéro. Sans numéro (Trade
 * Republic), le seul compte déclaré de la banque et du type donnés par le relevé ; sinon aucun.
 */
export function declaredAccount(statement: StatementAccount, accounts: readonly Account[]): Account | undefined {
  const sameBank = accounts.filter((a) => a.bank === statement.bank)
  if (statement.number !== undefined) {
    const number = normalizeNumber(statement.number)
    return sameBank.find((a) => a.number !== undefined && normalizeNumber(a.number) === number)
  }
  const alike = sameBank.filter((a) => a.type === statement.type)
  return statement.type !== undefined && alike.length === 1 ? alike[0] : undefined
}

/**
 * Comptes déclarés qu'on peut choisir pour un compte de relevé inconnu : ceux de sa banque, sans
 * numéro quand le relevé en donne un (le choix le leur attribue).
 */
export function candidateAccounts(statement: StatementAccount, accounts: readonly Account[]): Account[] {
  return accounts.filter((a) => a.bank === statement.bank && (statement.number === undefined || a.number === undefined))
}

/** Relevé lu, rattaché aux comptes déclarés : ses opérations et ses soldes portent leur identifiant. */
export function attachAccounts(
  parsed: ParsedFile,
  ids: ReadonlyMap<string, AccountId>,
): { accountIds: AccountId[]; transactions: Transaction[]; closingBalances: Record<AccountId, number> } {
  const idOf = (key: string) => {
    const id = ids.get(key)
    if (id === undefined) throw new Error(`Compte du relevé non rattaché (${key}).`)
    return id
  }
  return {
    accountIds: [...new Set(parsed.accounts.map((a) => idOf(a.key)))],
    transactions: parsed.transactions.map((t) => ({ ...t, account: idOf(t.account) })),
    closingBalances: Object.fromEntries(Object.entries(parsed.closingBalances).map(([key, amount]) => [idOf(key), amount])),
  }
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
