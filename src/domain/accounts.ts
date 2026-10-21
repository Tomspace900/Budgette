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
  /**
   * Date de bascule : à partir de ce jour comptable, les opérations viennent de la banque reliée ;
   * avant, des relevés. Absente, le compte ne vit que de ses relevés.
   */
  syncFrom?: string
}

export const BANK_NAME: Record<Bank, string> = {
  boursobank: 'BoursoBank',
  traderepublic: 'Trade Republic',
  caisseepargne: "Caisse d'Épargne",
}

/** Compte qu'une banque reliée sait lire : le compte courant BoursoBank ou Caisse d'Épargne. */
export const hasConnector = (account: Pick<Account, 'bank' | 'type'>): boolean =>
  account.type === 'current' && (account.bank === 'boursobank' || account.bank === 'caisseepargne')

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
}

/** Numéro comparable : sans espaces ni séparateurs, en majuscules. */
const comparable = (number: string) => number.replace(/[\s.-]/g, '').toUpperCase()

/** Deux numéros de compte identiques, quelle que soit leur mise en forme. */
export const sameNumber = (a: string | undefined, b: string | undefined): boolean =>
  a !== undefined && b !== undefined && comparable(a) === comparable(b)

/**
 * Part d'un relevé importé dans un compte déclaré, rattachée à lui : on fait confiance au choix du
 * compte, avec trois vérifications. Le relevé vient de la banque du compte ; un numéro déjà connu
 * du compte se retrouve dans le relevé (un relevé sans numéro passe) ; un relevé de plusieurs
 * comptes se réduit à celui du compte, par son numéro ou par son type (Trade Republic). `number` :
 * le numéro que le compte apprend de ce relevé, s'il n'en avait pas. Lève une erreur lisible sinon.
 */
export function statementFor(parsed: ParsedFile, account: Account): { file: ParsedFile; number?: string } {
  if (parsed.bank !== account.bank) {
    throw new Error(`Ce relevé est un export ${BANK_NAME[parsed.bank]}, pas ${BANK_NAME[account.bank]}.`)
  }
  if (parsed.accounts.length === 0) throw new Error('Ce relevé ne contient aucune opération.')
  let candidates = parsed.accounts
  const numbers = candidates.flatMap((s) => (s.number === undefined ? [] : [s.number]))
  if (account.number !== undefined && numbers.length > 0) {
    candidates = candidates.filter((s) => s.number !== undefined && comparable(s.number) === comparable(account.number!))
    if (candidates.length === 0) {
      throw new Error(`Ce relevé est celui du compte n° ${numbers.join(', ')}, pas de « ${account.name} » (n° ${account.number}).`)
    }
  }
  if (candidates.some((s) => s.type !== undefined)) {
    candidates = candidates.filter((s) => s.type === account.type)
    if (candidates.length === 0) throw new Error(`Ce relevé ne contient aucune opération de type ${ACCOUNT_TYPE_LABEL[account.type].toLowerCase()}.`)
  }
  if (candidates.length > 1) {
    throw new Error(`Ce relevé couvre plusieurs comptes (n° ${numbers.join(', ')}) : exporter le compte seul.`)
  }
  const [statement] = candidates
  const transactions = parsed.transactions.filter((t) => t.account === statement.key).map((t) => ({ ...t, account: account.id }))
  const dates = transactions.map((t) => t.bookedOn).sort()
  const balance = parsed.closingBalances[statement.key]
  return {
    file: {
      ...parsed,
      accounts: [statement],
      transactions,
      from: dates[0] ?? '',
      to: dates.at(-1) ?? '',
      closingBalances: balance === undefined ? {} : { [account.id]: balance },
    },
    number: account.number === undefined ? statement.number : undefined,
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
