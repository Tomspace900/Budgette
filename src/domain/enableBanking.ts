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

export const isSynced = (id: string): boolean => id.startsWith(SYNCED_PREFIX)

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

/** Compte d'une session, en compte Budgette proposé : à rapprocher des comptes connus comme ceux d'un relevé. */
export function sessionAccount(account: EbSessionAccount, bank: Bank): Account {
  const number = accountNumberOf(account.account_id?.iban)
  const name = account.name?.trim() || account.details?.trim() || account.product?.trim() || BANK_NAME[bank]
  const kind = fold(`${name} ${account.product ?? ''}`)
  return {
    id: `${bank}:${number ?? account.uid}`,
    bank,
    type: /livret|ldd|lep\b/.test(kind) ? 'savings' : /\bpea\b|titres/.test(kind) ? 'investment' : 'current',
    name,
    number,
  }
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
  if (bank === 'caisseepargne') return { kind: kindOf(bankType, raw), name: cleanLabel(raw), date: factureDate(raw) }
  return genericLabel(raw)
}

/**
 * Opérations comptabilisées d'un compte, au format Budgette. Les opérations en attente sont
 * écartées : leur libellé et leur date changent souvent au moment où elles passent.
 */
export function toTransactions(
  raw: readonly EbTransaction[],
  target: { account: AccountId; bank: Bank; accountNumber?: string },
): Transaction[] {
  const seen = new Map<string, number>()
  const result: Transaction[] = []
  for (const tx of raw) {
    if (tx.status === 'PDNG') continue
    const bookedOn = [tx.booking_date, tx.value_date, tx.transaction_date].find((d) => d && ISO_DATE.test(d))
    const text = tx.transaction_amount?.amount?.trim() ?? ''
    if (!bookedOn || text === '' || !Number.isFinite(Number(text))) continue
    const magnitude = Math.abs(parseDecimalAmount(text))
    const amount =
      tx.credit_debit_indicator === 'DBIT' ? -magnitude : tx.credit_debit_indicator === 'CRDT' ? magnitude : parseDecimalAmount(text)

    const outgoing = amount < 0
    const counterparty = (outgoing ? tx.creditor : tx.debtor)?.name?.trim() || undefined
    const counterpartyIban = (outgoing ? tx.creditor_account : tx.debtor_account)?.iban?.replace(/\s/g, '') || undefined
    const bankType = tx.bank_transaction_code?.description?.trim() || undefined
    const rawLabel =
      (tx.remittance_information ?? [])
        .map((line) => line.trim())
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ') ||
      counterparty ||
      bankType ||
      'Opération'
    const read = describe(target.bank, rawLabel, bankType ?? '')
    // Un libellé que la banque n'a pas su découper : le nom du tiers, quand l'API le donne, est plus lisible.
    const label = read.kind === 'other' && read.name === rawLabel && counterparty ? counterparty : read.name
    const purchase = [read.date, tx.transaction_date].find((d) => d && ISO_DATE.test(d))
    const date = purchase && purchase <= bookedOn ? purchase : bookedOn

    const reference = tx.entry_reference?.trim() || tx.transaction_id?.trim()
    const key = reference
      ? `${SYNCED_PREFIX}${target.account}:${reference}`
      : `${SYNCED_PREFIX}${target.account}:${bookedOn}:${amount}:${rawLabel}`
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
      counterpartyName: counterparty,
      counterpartyIban,
      accountNumber: target.accountNumber,
    })
  }
  return result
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

/**
 * Opérations reçues sans celles que l'autre source a déjà apportées. Un même compte peut passer
 * par un relevé CSV puis par l'API (ou l'inverse) : leurs identifiants diffèrent, mais une
 * opération inconnue qui a, sur le même compte, le même jour comptable et le même montant
 * qu'une opération de l'autre source est la même. On compte les occurrences : deux cafés à 2 €
 * le même jour restent deux opérations.
 */
export function withoutOtherSource<T extends Pick<Transaction, 'id' | 'account' | 'bookedOn' | 'amount'>>(
  incoming: readonly T[],
  existing: readonly Pick<Transaction, 'id' | 'account' | 'bookedOn' | 'amount'>[],
): T[] {
  const known = new Set(existing.map((t) => t.id))
  const key = (t: Pick<Transaction, 'id' | 'account' | 'bookedOn' | 'amount'>) =>
    `${isSynced(t.id)}|${t.account}|${t.bookedOn}|${t.amount}`
  // Opérations enregistrées de chaque source, par clé ; une opération entrante cherche celles de l'autre.
  const stored = new Map<string, number>()
  for (const t of existing) stored.set(key(t), (stored.get(key(t)) ?? 0) + 1)
  return incoming.filter((t) => {
    if (known.has(t.id)) return true
    const other = key({ ...t, id: isSynced(t.id) ? '' : SYNCED_PREFIX })
    const left = stored.get(other) ?? 0
    if (left === 0) return true
    stored.set(other, left - 1)
    return false
  })
}
