import { budgetMonthOf } from '../budgetMonth'
import { parseCsv } from '../csv'
import { parseDecimalAmount } from '../money'
import type { StatementAccount } from '../accounts'
import type { ParsedFile, Transaction, TxKind } from '../types'

const REQUIRED = [
  'date',
  'account_type',
  'category',
  'type',
  'name',
  'amount',
  'fee',
  'tax',
  'description',
  'transaction_id',
  'counterparty_name',
  'counterparty_iban',
  'mcc_code',
] as const

/** Virements entre le compte espèces et le PEA : toujours neutres. */
export const TR_INTERNAL_TYPES = ['TRANSFER_IN', 'TRANSFER_OUT']

/**
 * Un client Trade Republic a un compte espèces et, au plus, un PEA. L'export ne donne aucun
 * numéro : chaque ligne va au compte déclaré du type de sa colonne `account_type`.
 */
const ACCOUNTS: Record<'tr' | 'pea', StatementAccount> = {
  tr: { key: 'tr', bank: 'traderepublic', type: 'current' },
  pea: { key: 'pea', bank: 'traderepublic', type: 'investment' },
}

export function isTradeRepublicCsv(text: string): boolean {
  return /^﻿?"?datetime"?,"?date"?,"?account_type"?,/.test(text)
}

export function parseTradeRepublic(text: string): ParsedFile {
  const [header, ...rows] = parseCsv(text, ',')
  const col = Object.fromEntries(REQUIRED.map((name) => [name, header?.indexOf(name) ?? -1])) as Record<
    (typeof REQUIRED)[number],
    number
  >
  const missing = REQUIRED.filter((name) => col[name] === -1)
  if (missing.length > 0) {
    throw new Error(`Export Trade Republic : colonnes manquantes (${missing.join(', ')}).`)
  }

  const transactions = rows.map((row): Transaction => {
    const type = row[col.type]
    const date = row[col.date]
    const account = row[col.account_type] === 'PEA' ? 'pea' : 'tr'
    const kind = kindOf(type, row[col.category])
    const name = row[col.name]
    const description = row[col.description]
    return {
      id: `tr:${row[col.transaction_id]}`,
      account,
      bookedOn: date,
      date,
      budgetMonth: budgetMonthOf(date, false),
      amount: parseDecimalAmount(row[col.amount]),
      kind,
      flow: TR_INTERNAL_TYPES.includes(type) ? 'internal' : 'external',
      label: labelOf(kind, name, description),
      rawLabel: name || description,
      note: description || undefined,
      isSalary: false,
      bankCategory: row[col.category],
      bankType: type,
      mcc: row[col.mcc_code] || undefined,
      fee: optionalAmount(row[col.fee]),
      tax: optionalAmount(row[col.tax]),
      counterpartyIban: row[col.counterparty_iban] || undefined,
      counterpartyName: row[col.counterparty_name] || undefined,
    }
  })

  const dates = transactions.map((t) => t.bookedOn).sort()
  return {
    bank: 'traderepublic',
    accounts: [...new Set(transactions.map((t) => t.account as 'tr' | 'pea'))].map((id) => ACCOUNTS[id]),
    transactions,
    from: dates[0] ?? '',
    to: dates[dates.length - 1] ?? '',
    closingBalances: {},
  }
}

function kindOf(type: string, category: string): TxKind {
  if (type.startsWith('CARD')) return 'card'
  if (type === 'INTEREST_PAYMENT') return 'interest'
  if (category === 'TRADING') return 'trade'
  if (type.startsWith('TRANSFER')) return 'transfer'
  return 'other'
}

function labelOf(kind: TxKind, name: string, description: string): string {
  if (kind === 'interest') return 'Intérêts'
  if (kind === 'card') {
    // La description porte l'enseigne (« U EXPRESS 9235287 »), le nom parfois
    // seulement la raison sociale (« SARL SARL DISCAP »). Certains exports n'ont en
    // description que « TR Card Transaction » : l'enseigne est alors dans le nom.
    const source = /^TR Card Transaction$/i.test(description.trim()) ? name : description
    const shop = source.replace(/\s*\d{6,}$/, '').replace(/\s+/g, ' ').trim()
    return shop || name
  }
  return name || description
}

function optionalAmount(raw: string): number | undefined {
  return raw === '' ? undefined : parseDecimalAmount(raw)
}
