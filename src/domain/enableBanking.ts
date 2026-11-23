import { type Account, sameNumber } from './accounts'
import { bankDisplayName, bankSlugOf, getBankAdapter } from './banks'
import { budgetMonthOf } from './budgetMonth'
import { parseDecimalAmount } from './money'
import type { AccountId, Bank, Transaction, TxKind } from './types'

export { bankSlugOf }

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
export const isCardAccount = (account: EbSessionAccount, bank?: Bank): boolean => {
  const skip = bank !== undefined ? (getBankAdapter(bank)?.eb?.skipCardAccounts ?? true) : true
  return skip && account.cash_account_type === 'CARD'
}

/**
 * Compte d'une session, en compte Budgette proposé : à rapprocher des comptes connus comme ceux
 * d'un relevé. Le `name` d'un compte courant est souvent le nom du titulaire : on ne le garde que
 * pour une carte (« Carte Visa Ultim - M. … » → « Carte Visa Ultim ») ou un livret.
 */
export function sessionAccount(account: EbSessionAccount, bank: Bank, bankName?: string): Account {
  const number = accountNumberOf(account.account_id?.iban)
  const card = isCardAccount(account, bank)
  const given = account.name?.split(' - ')[0]?.trim() ?? ''
  const kind = fold(`${given} ${account.product ?? ''} ${account.details ?? ''}`)
  const type =
    account.cash_account_type === 'SVGS' || /livret|ldd|lep\b/.test(kind) ? 'savings' : /\bpea\b|titres/.test(kind) ? 'investment' : 'current'
  const label = bankDisplayName(bank, bankName)
  const name = card ? (/carte|card/i.test(given) ? given : `Carte ${given}`.trim()) : type === 'current' ? label : given || label
  // Sans IBAN (une carte), l'empreinte du compte le retrouve d'un accès à l'autre.
  const key = number ?? account.identification_hash ?? account.uid
  return { id: card ? `${bank}:carte:${key}` : `${bank}:${key}`, bank, type, name, number }
}

/**
 * Comptes d'une session. Une banque peut présenter la carte comme un compte à part (BoursoBank) :
 * ses paiements partent du compte courant, elle prend donc son numéro, et se rattache à lui comme
 * un relevé qui le nomme. Elle garde son propre identifiant, qui distingue ses opérations.
 */
export function sessionAccounts(accounts: readonly EbSessionAccount[], bank: Bank, bankName?: string): Account[] {
  const proposed = accounts.map((a) => sessionAccount(a, bank, bankName))
  const current = proposed.filter((p, i) => !isCardAccount(accounts[i], bank) && p.type === 'current' && p.number)
  return proposed.map((p, i) =>
    isCardAccount(accounts[i], bank) && current.length === 1 ? { ...p, number: current[0].number } : p,
  )
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Correspondance entre codes famille / sous-famille ISO 20022 et nature Budgette. */
const ISO_KINDS: Record<string, TxKind> = {
  CCRD: 'card',
  POSD: 'card',
  POSC: 'card',
  CWDL: 'withdrawal',
  IDDT: 'directDebit',
  RDDT: 'directDebit',
  PMDD: 'directDebit',
  ICDT: 'transfer',
  RCDT: 'transfer',
  SALA: 'transfer',
  STDO: 'transfer',
  INTR: 'interest',
  SECU: 'trade',
}

function isoKindOf(bankCode?: EbTransaction['bank_transaction_code']): TxKind | undefined {
  if (!bankCode) return undefined
  const parts = [bankCode.sub_code, bankCode.code]
    .filter((s): s is string => typeof s === 'string' && s.trim() !== '')
    .flatMap((s) => s.toUpperCase().split(/[^A-Z0-9]+/).reverse())
  for (const token of parts) {
    if (token in ISO_KINDS) return ISO_KINDS[token]
  }
  return undefined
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
 * lisent le libellé continuent de s'appliquer. Sans adaptateur dédié, les codes ISO 20022
 * priment avant le repli sur le libellé générique.
 */
function describe(
  bank: Bank,
  raw: string,
  bankType: string,
  bankCode?: EbTransaction['bank_transaction_code'],
): { kind: TxKind; name: string; date?: string } {
  const adapter = getBankAdapter(bank)
  const isoKind = isoKindOf(bankCode)
  if (adapter?.eb?.describe) {
    const described = adapter.eb.describe(raw, bankType)
    return described.kind === 'other' && isoKind ? { ...described, kind: isoKind } : described
  }
  const generic = genericLabel(raw)
  return isoKind ? { ...generic, kind: isoKind } : generic
}

const isPending = (tx: EbTransaction): boolean => tx.status === 'PDNG'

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
    const read = describe(target.bank, rawLabel, bankType ?? '', tx.bank_transaction_code)
    // Un libellé que la banque n'a pas su découper : le nom du tiers, quand l'API le donne, est plus lisible.
    const label = read.kind === 'other' && read.name === rawLabel && counterparty ? counterparty : read.name
    // Virement reçu ou émis : la ligne suivante du motif (hors référence technique) est le nom de l'autre partie (BoursoBank).
    const nonRef = rest.filter((line) => !/^r[ée]f\s*:/i.test(line))
    const party = counterparty ?? (read.kind === 'transfer' && nonRef.length === 1 ? nonRef[0] : undefined)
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
export function closingBalance(
  balances: readonly EbBalance[],
  today: string,
): { amount: number; asOf: string; balanceType?: string } | undefined {
  const rank = (b: EbBalance) => {
    const i = BALANCE_TYPES.indexOf(b.balance_type ?? '')
    return i === -1 ? BALANCE_TYPES.length : i
  }
  const best = [...balances]
    .filter((b) => b.balance_amount?.amount && Number.isFinite(Number(b.balance_amount.amount)))
    .sort((a, b) => rank(a) - rank(b))[0]
  if (!best) return undefined
  const asOf = best.reference_date && ISO_DATE.test(best.reference_date) ? best.reference_date : today
  return {
    amount: parseDecimalAmount(best.balance_amount.amount),
    asOf,
    ...(best.balance_type ? { balanceType: best.balance_type } : {}),
  }
}

/** Compte de la banque, désigné par son numéro : il fait l'identifiant de ses opérations (`readTransactions`). */
export const bankAccountKey = (bank: Bank, number: string): string => `${bank}:${number}`

const DAY_MS = 86_400_000
const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/** Jours relus à chaque synchronisation : une opération comptabilisée en retard y est rattrapée. */
const OVERLAP_DAYS = 10

/** Historique que la banque donne : au-delà, une date de bascule laisserait un trou. */
export const BANK_HISTORY_DAYS = 90

/**
 * Date de bascule d'un compte : le jour comptable de son dernier relevé, qui vient alors entier de
 * la banque (un export fait en cours de journée n'a qu'une partie de ce jour). Sans relevé, tout
 * l'historique de la banque. Lève une erreur lisible si la banque ne remonte pas jusque-là.
 */
export function switchDate(account: AccountId, transactions: readonly Pick<Transaction, 'id' | 'account' | 'bookedOn'>[], today: string): string {
  const oldest = shiftDay(today, -(BANK_HISTORY_DAYS - 1))
  const last = transactions.reduce<string | undefined>(
    (max, t) => (t.account === account && !isSynced(t) && (!max || t.bookedOn > max) ? t.bookedOn : max),
    undefined,
  )
  if (last === undefined) return oldest
  if (last < oldest) {
    throw new Error(`Le dernier relevé date du ${last} et la banque ne remonte qu'au ${oldest} : importer d'abord un relevé plus récent.`)
  }
  return last
}

/** Écart minimal entre deux lectures d'un compte. */
const READ_GAP_MS = 3_600_000
/** Lectures d'un compte permises sur 24 heures glissantes : la limite DSP2 sans l'utilisateur. */
export const READS_PER_DAY = 4

/**
 * Lectures d'un compte encore comptées (dernières 24 heures), et l'heure à partir de laquelle une
 * nouvelle lecture est permise si elle ne l'est pas tout de suite : une heure après la précédente,
 * et pas plus de `READS_PER_DAY` sur 24 heures.
 */
export function readLimit(reads: readonly string[], now: number): { recent: string[]; blockedUntil?: number } {
  const recent = reads.filter((r) => now - Date.parse(r) < DAY_MS).sort()
  const last = recent.at(-1)
  const gapEnd = last ? Date.parse(last) + READ_GAP_MS : 0
  const dayEnd = recent.length >= READS_PER_DAY ? Date.parse(recent[recent.length - READS_PER_DAY]) + DAY_MS : 0
  const until = Math.max(gapEnd, dayEnd)
  return until > now ? { recent, blockedUntil: until } : { recent }
}

/** Durée d'accès que DSP2 permet sans repasser par la banque. */
const CONSENT_MAX_DAYS = 180
/** Durée demandée quand la banque ne dit pas son maximum. */
const CONSENT_DEFAULT_DAYS = 90
/** À moins de ces jours de sa fin, l'accès est signalé à renouveler. */
export const ACCESS_WARNING_DAYS = 14

/** Fin de l'accès à demander : le maximum de la banque (`maximum_consent_validity`, en secondes), 180 jours au plus. */
export function consentUntil(maximumSeconds: number | null | undefined, now: number): string {
  const days = maximumSeconds && maximumSeconds > 0 ? Math.min(maximumSeconds / 86_400, CONSENT_MAX_DAYS) : CONSENT_DEFAULT_DAYS
  return new Date(now + Math.floor(days * DAY_MS)).toISOString()
}

/** État d'un accès à la banque : `ending` à moins de `ACCESS_WARNING_DAYS` jours de sa fin. */
export function accessState(validUntil: string, now: number): 'valid' | 'ending' | 'expired' {
  const end = Date.parse(validUntil)
  if (end <= now) return 'expired'
  return end - now < ACCESS_WARNING_DAYS * DAY_MS ? 'ending' : 'valid'
}

/**
 * Comptes basculés qu'une nouvelle session ne couvre plus : la banque laisse décocher des comptes
 * pendant l'autorisation.
 */
export function uncovered<T extends Pick<Account, 'number'>>(connected: readonly T[], accounts: readonly { number?: string; card: boolean }[]): T[] {
  return connected.filter((c) => !accounts.some((a) => !a.card && sameNumber(a.number, c.number)))
}

/** Premier jour à demander à la banque :la date de bascule, puis quelques jours avant la dernière opération reçue. */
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
