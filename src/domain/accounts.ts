import type { AccountId, Bank, ParsedFile, Transaction } from './types'

/**
 * - current    : compte courant (ou compte espèces) : les dépenses et les revenus y passent
 * - savings    : livret d'épargne (Livret A, LDDS, LEP…), qui n'échange qu'avec un compte du
 *                titulaire
 * - investment : placement (PEA, compte-titres) : les achats y sont de l'investissement
 */
export type AccountType = 'current' | 'savings' | 'investment'

/** Compte bancaire suivi. Seul son type compte dans les calculs ; le reste sert à l'affichage et à l'import. */
export interface Account {
  id: AccountId
  bank: Bank
  type: AccountType
  name: string
  /** Numéro tel que l'export le donne : retrouve le compte d'un import à l'autre. */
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

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  current: 'Compte courant',
  savings: 'Épargne',
  investment: 'Placement',
}

/**
 * Comptes des opérations importées avant que les comptes soient des réglages : leurs identifiants
 * restent ceux des opérations enregistrées.
 */
const LEGACY_ACCOUNTS: Record<string, Account> = {
  bourso: { id: 'bourso', bank: 'boursobank', type: 'current', name: 'BoursoBank' },
  livretA: { id: 'livretA', bank: 'boursobank', type: 'savings', name: 'Livret A' },
  tr: { id: 'tr', bank: 'traderepublic', type: 'current', name: 'Trade Republic' },
  pea: { id: 'pea', bank: 'traderepublic', type: 'investment', name: 'PEA' },
  ce: { id: 'ce', bank: 'caisseepargne', type: 'current', name: "Caisse d'Épargne" },
}

/**
 * Compte d'un identifiant : celui des réglages, sinon celui d'un import ancien, sinon un compte
 * courant de la banque que l'identifiant porte en préfixe (`boursobank:…`).
 */
export function accountOf(id: AccountId, accounts: readonly Account[] = []): Account {
  const known = accounts.find((a) => a.id === id) ?? LEGACY_ACCOUNTS[id]
  if (known) return known
  const bank = id.split(':')[0]
  return { id, bank: bank in BANK_NAME ? (bank as Bank) : 'boursobank', type: 'current', name: id }
}

/** Type du compte d'une opération. */
export function accountType(t: Pick<Transaction, 'account'>, accounts: readonly Account[] = []): AccountType {
  return accountOf(t.account, accounts).type
}

/**
 * Comptes à présenter : ceux des réglages, puis ceux des opérations qui n'y sont pas encore, avec
 * le numéro lu dans leurs opérations.
 */
export function knownAccounts(accounts: readonly Account[] = [], transactions: readonly Transaction[]): Account[] {
  const list = [...accounts]
  for (const t of transactions) {
    if (list.some((a) => a.id === t.account)) continue
    const account = accountOf(t.account, accounts)
    list.push(t.accountNumber ? { ...account, number: t.accountNumber } : account)
  }
  return list
}

/**
 * Compte lu dans un relevé, rapproché des comptes connus. `match` : le compte connu retenu, ou
 * proposé ; `sure` : retrouvé par son numéro ou son identifiant, sans rien demander.
 */
export interface AccountProposal {
  account: Account
  match?: AccountId
  sure: boolean
}

/**
 * Rapproche les comptes lus dans un relevé (identifiant provisoire, type deviné) des comptes
 * connus. Sûr : même banque et même numéro (comparé aussi aux numéros des opérations déjà
 * importées), sinon même identifiant. Proposé seulement : le seul compte connu de cette banque et
 * de ce type quand l'un des deux n'a pas de numéro (relevé Caisse d'Épargne renommé). Ce qui n'est
 * pas sûr se confirme à l'import.
 */
export function proposeAccounts(
  parsed: readonly Account[],
  accounts: readonly Account[],
  transactions: readonly Transaction[],
): AccountProposal[] {
  const known = knownAccounts(accounts, transactions)
  return parsed.map((p) => {
    const byNumber =
      p.number === undefined
        ? undefined
        : (known.find((a) => a.bank === p.bank && a.number === p.number) ??
          known.find((a) => a.bank === p.bank && transactions.some((t) => t.account === a.id && t.accountNumber === p.number)))
    const sure = (byNumber ?? known.find((a) => a.id === p.id))?.id
    if (sure !== undefined) return { account: p, match: sure, sure: true }
    const alike = known.filter((a) => a.bank === p.bank && a.type === p.type)
    const byKind = alike.length === 1 && (p.number === undefined || alike[0].number === undefined) ? alike[0] : undefined
    return { account: p, match: byKind?.id, sure: false }
  })
}

/**
 * Choix fait pour un compte lu : le compte connu auquel il correspond, ou le compte à créer
 * (nom et type confirmés).
 */
export type AccountChoice = { id: AccountId; target: AccountId } | { id: AccountId; create: Account }

/** Choix sans rien demander : chaque compte lu va au compte proposé, sinon devient un compte nouveau. */
export function defaultChoices(proposals: readonly AccountProposal[]): AccountChoice[] {
  return proposals.map(({ account, match }) => (match === undefined ? { id: account.id, create: account } : { id: account.id, target: match }))
}

/** Identifiant libre pour un compte nouveau : celui que le relevé propose, suffixé s'il est pris. */
export function freeAccountId(id: AccountId, taken: readonly AccountId[]): AccountId {
  if (!taken.includes(id)) return id
  let n = 2
  while (taken.includes(`${id}-${n}`)) n++
  return `${id}-${n}`
}

const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'compte'

/**
 * Identifiant d'un compte créé à la main, sans numéro : celui des relevés Trade Republic (`tr`,
 * `pea`), que l'import reconnaît à coup sûr ; sinon la banque et le nom. Un compte BoursoBank ou
 * Caisse d'Épargne est proposé au premier import qui le concerne, puis reconnu par le numéro de
 * ses opérations.
 */
export function newAccountId(account: Pick<Account, 'bank' | 'type' | 'name'>, taken: readonly AccountId[]): AccountId {
  const tr = account.bank === 'traderepublic' ? { current: 'tr', investment: 'pea', savings: undefined }[account.type] : undefined
  return freeAccountId(tr ?? `${account.bank}:${slug(account.name)}`, taken)
}

/**
 * Relevé lu, rattaché aux comptes choisis : ses opérations et ses soldes portent l'identifiant
 * retenu. `created` : les comptes nouveaux, à ajouter aux réglages.
 */
export function assignAccounts(
  parsed: ParsedFile,
  choices: readonly AccountChoice[],
): { accountIds: AccountId[]; transactions: Transaction[]; closingBalances: Record<AccountId, number>; created: Account[] } {
  const ids = new Map(choices.map((c) => [c.id, 'target' in c ? c.target : c.create.id]))
  const idOf = (id: AccountId) => ids.get(id) ?? id
  return {
    accountIds: [...new Set(parsed.accounts.map((a) => idOf(a.id)))],
    transactions: parsed.transactions.map((t) => ({ ...t, account: idOf(t.account) })),
    closingBalances: Object.fromEntries(Object.entries(parsed.closingBalances).map(([id, amount]) => [idOf(id), amount])),
    created: choices.flatMap((c) => ('create' in c ? [c.create] : [])),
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
