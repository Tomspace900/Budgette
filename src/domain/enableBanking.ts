import { type Account, BANK_NAME } from './accounts'
import { budgetMonthOf } from './budgetMonth'
import { parseDecimalAmount } from './money'
import { readLabel } from './parsers/bourso'
import { cleanLabel, kindOf } from './parsers/caisseEpargne'
import type { AccountId, Bank, Transaction, TxKind } from './types'

/*
 * Lecture des réponses de l'API Enable Banking (accès aux comptes DSP2), transformées en
 * opérations Budgette. Les appels eux-mêmes sont dans `convex/banks.ts`. L'API renvoie souvent
 * `null` pour un champ absent : chaque champ est donc lu comme facultatif.
 */

/** Banque proposée par l'API (« ASPSP »), telle que `GET /aspsps` la décrit. */
export interface EbAspsp {
  name: string
  country: string
  /** Durée maximale d'un accès, en secondes. */
  maximum_consent_validity?: number | null
  psu_types?: string[] | null
  beta?: boolean | null
}

/** Compte d'une session (`POST /sessions`, `GET /sessions/{id}`). */
export interface EbSessionAccount {
  uid: string
  account_id?: { iban?: string | null } | null
  name?: string | null
  details?: string | null
  product?: string | null
  currency?: string | null
  /** Empreinte du compte, stable d'une session à l'autre (l'`uid` change à chaque accès). */
  identification_hash?: string | null
  /** Type ISO 20022 : `CACC` compte courant, `CARD` carte, `SVGS` épargne… */
  cash_account_type?: string | null
}

export interface EbTransaction {
  entry_reference?: string | null
  transaction_id?: string | null
  transaction_amount: { currency: string; amount: string }
  creditor?: { name?: string | null } | null
  debtor?: { name?: string | null } | null
  creditor_account?: { iban?: string | null } | null
  debtor_account?: { iban?: string | null } | null
  bank_transaction_code?: { description?: string | null; code?: string | null; sub_code?: string | null } | null
  credit_debit_indicator?: 'CRDT' | 'DBIT' | null
  merchant_category_code?: string | null
  /** Texte libre de la banque, quand le motif est vide (Trade Republic…). */
  note?: string | null
  additional_information?: string | null
  /** `BOOK` : comptabilisée ; `PDNG` : en attente. */
  status?: string | null
  booking_date?: string | null
  value_date?: string | null
  transaction_date?: string | null
  remittance_information?: string[] | null
}

export interface EbBalance {
  balance_amount: { currency: string; amount: string }
  balance_type?: string | null
  reference_date?: string | null
}

/** Préfixe des opérations reçues par l'API : il les distingue de celles lues dans un relevé CSV. */
const SYNCED_PREFIX = 'eb:'

/** Opération reçue de la banque, pas lue dans un relevé. */
export const isSynced = (t: Pick<Transaction, 'id'>): boolean => t.id.startsWith(SYNCED_PREFIX)

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()

/** Banque Budgette d'une banque de l'API, d'après son nom ; absente, Budgette ne la lit pas encore. */
export function bankOfAspsp(name: string): Bank | undefined {
  const folded = fold(name)
  if (folded.includes('bourso')) return 'boursobank'
  if (/caisse d.?epargne/.test(folded)) return 'caisseepargne'
  if (folded.includes('trade republic')) return 'traderepublic'
  return undefined
}

/**
 * Numéro de compte d'un IBAN français, tel que les relevés le donnent (11 caractères après les
 * codes banque et guichet) ; un IBAN étranger est gardé entier.
 */
export function accountNumberOf(iban: string | null | undefined): string | undefined {
  const compact = iban?.replace(/\s/g, '').toUpperCase()
  if (!compact) return undefined
  return /^FR\d{2}[0-9A-Z]{23}$/.test(compact) ? compact.slice(14, 25) : compact
}

/** Une carte : la banque la présente comme un compte à part (BoursoBank). */
export const isCardAccount = (account: EbSessionAccount): boolean => account.cash_account_type === 'CARD'

/**
 * Compte d'une session, en compte Budgette proposé : à rapprocher des comptes connus comme ceux
 * d'un relevé. Le `name` d'un compte courant est souvent le nom du titulaire : on ne le garde que
 * pour une carte (« Carte Visa Ultim - M. … » → « Carte Visa Ultim ») ou un livret.
 */
export function sessionAccount(account: EbSessionAccount, bank: Bank): Account {
  const number = accountNumberOf(account.account_id?.iban)
  const card = isCardAccount(account)
  const given = account.name?.split(' - ')[0]?.trim() ?? ''
  const kind = fold(`${given} ${account.product ?? ''} ${account.details ?? ''}`)
  const type =
    account.cash_account_type === 'SVGS' || /livret|ldd|lep\b/.test(kind) ? 'savings' : /\bpea\b|titres/.test(kind) ? 'investment' : 'current'
  const name = card ? (/carte|card/i.test(given) ? given : `Carte ${given}`.trim()) : type === 'current' ? BANK_NAME[bank] : given || BANK_NAME[bank]
  // Sans IBAN (une carte), l'empreinte du compte le retrouve d'un accès à l'autre.
  const key = number ?? account.identification_hash ?? account.uid
  return { id: card ? `${bank}:carte:${key}` : `${bank}:${key}`, bank, type, name, number }
}

/**
 * Comptes d'une session. Une banque peut présenter la carte comme un compte à part (BoursoBank) :
 * ses paiements partent du compte courant, elle prend donc son numéro, et se rattache à lui comme
 * un relevé qui le nomme. Elle garde son propre identifiant, qui distingue ses opérations.
 */
export function sessionAccounts(accounts: readonly EbSessionAccount[], bank: Bank): Account[] {
  const proposed = accounts.map((a) => sessionAccount(a, bank))
  const current = proposed.filter((p, i) => accounts[i].cash_account_type !== 'CARD' && p.type === 'current' && p.number)
  return proposed.map((p, i) =>
    accounts[i].cash_account_type === 'CARD' && current.length === 1 ? { ...p, number: current[0].number } : p,
  )
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** « … FACT 120826 » : date d'achat d'une carte Caisse d'Épargne. */
function factureDate(raw: string): string | undefined {
  const match = /\bFACT (\d{2})(\d{2})(\d{2})$/.exec(raw)
  return match ? `20${match[3]}-${match[2]}-${match[1]}` : undefined
}

function genericLabel(raw: string): { kind: TxKind; name: string } {
  if (/^(CB|CARTE)\s/.test(raw)) return { kind: 'card', name: raw.replace(/^(CB|CARTE)\s+/, '') }
  if (/^RETRAIT/.test(raw)) return { kind: 'withdrawal', name: raw }
  if (/^PRLV\s/.test(raw)) return { kind: 'directDebit', name: raw.replace(/^PRLV( SEPA)?\s+/, '') }
  if (/^VIR\s/.test(raw)) return { kind: 'transfer', name: raw.replace(/^VIR( SEPA| INST)?\s+/, '') }
  return { kind: 'other', name: raw }
}

/**
 * Nature, nom lisible et date d'achat, lus dans le libellé comme le fait le relevé de la même
 * banque : une opération reçue par l'API ressemble ainsi à celle du CSV, et les règles qui
 * lisent le libellé continuent de s'appliquer.
 */
function describe(bank: Bank, raw: string, bankType: string): { kind: TxKind; name: string; date?: string } {
  if (bank === 'boursobank') return readLabel(raw)
  if (bank === 'caisseepargne') {
    // L'API ajoute le numéro de carte masqué (« … FACT 250826 344407******7 »), absent du relevé.
    const text = raw.replace(/\s+\d+\*+\d*$/, '')
    return { kind: kindOf(bankType, text), name: cleanLabel(text), date: factureDate(text) }
  }
  return genericLabel(raw)
}

export const isPending = (tx: EbTransaction): boolean => tx.status === 'PDNG'

/**
 * Chaque opération reçue, au format Budgette, dans l'ordre reçu : `undefined` pour une
 * opération illisible (sans date ni montant). Les opérations en attente sont converties comme
 * les autres, pour les voir ; `toTransactions` les écarte.
 */
export function readTransactions(
  raw: readonly EbTransaction[],
  target: { account: AccountId; bank: Bank; accountNumber?: string; key?: string },
): (Transaction | undefined)[] {
  // Rangs comptés à part pour les opérations en attente : leur départ ne décale pas les autres.
  const seenBooked = new Map<string, number>()
  const seenPending = new Map<string, number>()
  const result: (Transaction | undefined)[] = []
  for (const tx of raw) {
    const bookedOn = [tx.booking_date, tx.value_date, tx.transaction_date].find((d) => d && ISO_DATE.test(d))
    const text = tx.transaction_amount?.amount?.trim() ?? ''
    if (!bookedOn || text === '' || !Number.isFinite(Number(text))) {
      result.push(undefined)
      continue
    }
    const magnitude = Math.abs(parseDecimalAmount(text))
    const amount =
      tx.credit_debit_indicator === 'DBIT' ? -magnitude : tx.credit_debit_indicator === 'CRDT' ? magnitude : parseDecimalAmount(text)

    const outgoing = amount < 0
    const counterparty = (outgoing ? tx.creditor : tx.debtor)?.name?.trim() || undefined
    const counterpartyIban = (outgoing ? tx.creditor_account : tx.debtor_account)?.iban?.replace(/\s/g, '') || undefined
    const bankType = tx.bank_transaction_code?.description?.trim() || undefined
    // Première ligne du motif : celle que le relevé CSV donne comme libellé ; les suivantes
    // (échéance, référence, nom de l'émetteur d'un virement) vont en note.
    const [first, ...rest] = (tx.remittance_information ?? []).map((line) => line.trim().replace(/\s+/g, ' ')).filter(Boolean)
    const rawLabel =
      first ||
      tx.note?.trim() ||
      tx.additional_information?.trim() ||
      counterparty ||
      bankType ||
      'Opération'
    const read = describe(target.bank, rawLabel, bankType ?? '')
    // Un libellé que la banque n'a pas su découper : le nom du tiers, quand l'API le donne, est plus lisible.
    const label = read.kind === 'other' && read.name === rawLabel && counterparty ? counterparty : read.name
    // Virement reçu ou émis : la ligne suivante du motif est le nom de l'autre partie (BoursoBank).
    const party = counterparty ?? (read.kind === 'transfer' && rest.length === 1 ? rest[0] : undefined)
    const purchase = [read.date, tx.transaction_date].find((d) => d && ISO_DATE.test(d))
    const date = purchase && purchase <= bookedOn ? purchase : bookedOn

    const reference = tx.entry_reference?.trim() || tx.transaction_id?.trim()
    // Identifiant tiré du compte de la banque, pas du compte Budgette : un rattachement changé
    // garde les mêmes opérations, et deux comptes de la banque rattachés au même ne se mêlent pas.
    const source = `${SYNCED_PREFIX}${target.key ?? target.account}:`
    const key = reference ? `${source}${reference}` : `${source}${bookedOn}:${amount}:${rawLabel}`
    const seen = isPending(tx) ? seenPending : seenBooked
    const rank = seen.get(key) ?? 0
    seen.set(key, rank + 1)

    result.push({
      id: reference && rank === 0 ? key : `${key}:${rank}`,
      account: target.account,
      bookedOn,
      date,
      budgetMonth: budgetMonthOf(date, false),
      amount,
      kind: read.kind,
      flow: 'external',
      label: label || rawLabel,
      rawLabel,
      isSalary: false,
      bankType,
      note: rest.length > 0 ? rest.join(' · ') : undefined,
      counterpartyName: party,
      counterpartyIban,
      mcc: tx.merchant_category_code?.trim() || undefined,
      accountNumber: target.accountNumber,
    })
  }
  return result
}

/**
 * Opérations comptabilisées d'un compte, au format Budgette. Les opérations en attente sont
 * écartées : leur libellé et leur date changent souvent au moment où elles passent.
 */
export function toTransactions(
  raw: readonly EbTransaction[],
  target: { account: AccountId; bank: Bank; accountNumber?: string; key?: string },
): Transaction[] {
  const read = readTransactions(raw, target)
  return read.filter((t, i): t is Transaction => t !== undefined && !isPending(raw[i]))
}

/** Ordre de préférence des soldes : le solde comptable avant le solde disponible. */
const BALANCE_TYPES = ['CLBD', 'ITBD', 'XPCD', 'CLAV', 'ITAV', 'OPBD']

/** Dernier solde comptable connu d'un compte, en centimes. */
export function closingBalance(balances: readonly EbBalance[], today: string): { amount: number; asOf: string } | undefined {
  const rank = (b: EbBalance) => {
    const i = BALANCE_TYPES.indexOf(b.balance_type ?? '')
    return i === -1 ? BALANCE_TYPES.length : i
  }
  const best = [...balances]
    .filter((b) => b.balance_amount?.amount && Number.isFinite(Number(b.balance_amount.amount)))
    .sort((a, b) => rank(a) - rank(b))[0]
  if (!best) return undefined
  const asOf = best.reference_date && ISO_DATE.test(best.reference_date) ? best.reference_date : today
  return { amount: parseDecimalAmount(best.balance_amount.amount), asOf }
}

type Comparable = Pick<Transaction, 'id' | 'bookedOn' | 'amount' | 'accountNumber'>

/**
 * Opération d'un relevé CSV qui semble être la même qu'une opération lue à la banque : même
 * numéro de compte, même jour comptable, même montant, occurrences comptées dans l'ordre. Sert
 * seulement à comparer les deux à l'écran (libellés, dates) : rien n'est fusionné.
 */
export function statementTwins<T extends Comparable>(read: readonly Comparable[], statements: readonly T[]): (T | undefined)[] {
  const key = (t: Comparable) => `${t.accountNumber}|${t.bookedOn}|${t.amount}`
  const pool = new Map<string, T[]>()
  for (const t of statements) {
    if (!t.accountNumber || isSynced(t)) continue
    pool.set(key(t), [...(pool.get(key(t)) ?? []), t])
  }
  return read.map((t) => (t.accountNumber ? pool.get(key(t))?.shift() : undefined))
}

/** Compte de la banque, désigné par son numéro : il fait l'identifiant de ses opérations (`readTransactions`). */
export const bankAccountKey = (bank: Bank, number: string): string => `${bank}:${number}`

const DAY_MS = 86_400_000
const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/** Jours relus à chaque synchronisation : une opération comptabilisée en retard y est rattrapée. */
const OVERLAP_DAYS = 10

/** Date de bascule proposée : le lendemain du dernier jour comptable que les relevés du compte apportent. */
export function proposedSwitch(account: AccountId, transactions: readonly Transaction[], today: string): string {
  const last = transactions.reduce<string | undefined>(
    (max, t) => (t.account === account && !isSynced(t) && (!max || t.bookedOn > max) ? t.bookedOn : max),
    undefined,
  )
  return last ? shiftDay(last, 1) : today
}

/** Premier jour à demander à la banque : la date de bascule, puis quelques jours avant la dernière opération reçue. */
export function syncStart(syncFrom: string, lastSynced: string | undefined): string {
  const overlap = lastSynced ? shiftDay(lastSynced, -OVERLAP_DAYS) : syncFrom
  return overlap > syncFrom ? overlap : syncFrom
}

/**
 * Une seule source par compte : avant sa date de bascule, ses relevés ; à partir d'elle, la banque.
 * L'autre source reste en base, annotations comprises, mais ne compte plus : rien n'est dédoublonné
 * ni retiré. Un compte sans date de bascule ne garde que ses relevés.
 */
export function oneSourcePerAccount<T extends Pick<Transaction, 'id' | 'account' | 'bookedOn'>>(
  transactions: readonly T[],
  accounts: readonly Pick<Account, 'id' | 'syncFrom'>[],
): T[] {
  const from = new Map(accounts.map((a) => [a.id, a.syncFrom]))
  return transactions.filter((t) => {
    const syncFrom = from.get(t.account)
    if (syncFrom === undefined) return !isSynced(t)
    return isSynced(t) ? t.bookedOn >= syncFrom : t.bookedOn < syncFrom
  })
}

/** Opération autour de la bascule, telle que la comparaison la montre. */
export interface SwitchRow {
  tx: Transaction
  source: 'statement' | 'bank'
  /** Gardée après la bascule : un relevé avant la date, la banque à partir d'elle. */
  kept: boolean
  /** Même opération dans l'autre source (même numéro, jour, montant). */
  twin?: Transaction
}

/**
 * Opérations des relevés et de la banque autour d'une date de bascule (`days` jours de part et
 * d'autre), avec celles qui resteraient et leur jumelle dans l'autre source. Ne décide rien :
 * sert à vérifier la date avant de la valider.
 */
export function aroundSwitch(
  statements: readonly Transaction[],
  read: readonly Transaction[],
  syncFrom: string,
  days = 3,
): SwitchRow[] {
  const first = shiftDay(syncFrom, -days)
  const last = shiftDay(syncFrom, days - 1)
  const inWindow = (t: Transaction) => t.bookedOn >= first && t.bookedOn <= last
  const csv = statements.filter((t) => !isSynced(t) && inWindow(t))
  const bank = read.filter(inWindow)
  const twins = statementTwins(bank, csv)
  const twinOf = new Map(bank.flatMap((t, i) => (twins[i] ? [[twins[i]!.id, t] as const] : [])))
  const rows: SwitchRow[] = [
    ...csv.map((tx) => ({ tx, source: 'statement' as const, kept: tx.bookedOn < syncFrom, twin: twinOf.get(tx.id) })),
    ...bank.map((tx, i) => ({ tx, source: 'bank' as const, kept: tx.bookedOn >= syncFrom, twin: twins[i] })),
  ]
  return rows.sort((a, b) => a.tx.bookedOn.localeCompare(b.tx.bookedOn) || Number(a.source === 'bank') - Number(b.source === 'bank'))
}

/** Compte lu à la banque, tel que l'aperçu le montre : réponses brutes et conversion. */
export interface BankPreviewAccount {
  uid: string
  /** Compte Budgette proposé, comme pour un relevé. */
  proposal: Account
  card: boolean
  raw: EbSessionAccount
  balances: EbBalance[]
  closing?: { amount: number; asOf: string }
  /** Chaque opération reçue, et sa conversion (absente si illisible). */
  transactions: { raw: EbTransaction; tx?: Transaction }[]
  error?: string
}

/** Lecture d'une banque, affichée sans être enregistrée. */
export interface BankPreview {
  sessionId: string
  aspsp: { name: string; country: string }
  bank: Bank
  validUntil: string
  readAt: string
  from: string
  to: string
  accounts: BankPreviewAccount[]
}
