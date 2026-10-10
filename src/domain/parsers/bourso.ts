import { budgetMonthOf } from '../budgetMonth'
import { parseCsv } from '../csv'
import { parseDecimalAmount, parseFrenchAmount } from '../money'
import type { Account } from '../accounts'
import type { BalanceCheck, ParsedFile, Transaction, TxKind } from '../types'

// L'export contient deux colonnes « Solde » : l'index 6 est le montant de
// l'opération, l'index 10 le solde comptable. On lit donc par position.
const COL = {
  bookedOn: 0,
  valueDate: 1,
  label: 2,
  suggested: 3,
  category: 4,
  parentCategory: 5,
  amount: 6,
  accountNumber: 8,
  accountLabel: 9,
  balance: 10,
} as const

const EXPECTED_HEADER = [
  'Date Opération',
  'Date Valeur',
  'Libellé',
  'Libellé Suggéré',
  'Catégorie',
  'Catégorie Parente',
  'Solde',
  'Commentaire',
  'Numéro Compte',
  'Libellé Compte',
  'Solde',
  'Pointage',
]

export const BOURSO_INTERNAL_PARENTS = [
  'Mouvements internes créditeurs',
  'Mouvements internes débiteurs',
]

export function isBoursoCsv(text: string): boolean {
  return /^﻿?"?Date Opération"?;/.test(text)
}

export function parseBourso(text: string): ParsedFile {
  const [header, ...rows] = parseCsv(text, ';')
  if (!header || EXPECTED_HEADER.some((name, i) => header[i] !== name)) {
    throw new Error("Export BoursoBank : l'en-tête ne correspond pas au format attendu.")
  }

  const seen = new Map<string, number>()
  const accounts: Account[] = []
  const closingBalances: ParsedFile['closingBalances'] = {}
  const transactions = rows.map((row, i): Transaction => {
    if (row.length < EXPECTED_HEADER.length) {
      throw new Error(`Export BoursoBank : ligne ${i + 2} incomplète.`)
    }
    const rawLabel = row[COL.label]
    const bookedOn = row[COL.bookedOn]
    const amount = parseFrenchAmount(row[COL.amount])
    const accountNumber = row[COL.accountNumber]
    // Un export couvre tous les comptes du client, distingués par leur numéro.
    const account = `boursobank:${accountNumber}`
    if (!accounts.some((a) => a.id === account)) {
      const label = row[COL.accountLabel]
      accounts.push({
        id: account,
        bank: 'boursobank',
        type: /livret|ldd|lep\b/i.test(label) ? 'savings' : 'current',
        name: label || 'BoursoBank',
        number: accountNumber,
      })
    }
    const { kind, name, date } = readLabel(rawLabel)
    const category = row[COL.category]
    const parentCategory = row[COL.parentCategory]
    const isSalary = category === 'Salaire fixe' || parentCategory === 'Revenus du travail'
    const effectiveDate = date ?? bookedOn

    // Rang parmi les opérations identiques du fichier : deux cafés au même
    // prix le même jour restent deux opérations, et un réimport les retrouve.
    const key = `b:${accountNumber}:${bookedOn}:${amount}:${rawLabel}`
    const rank = seen.get(key) ?? 0
    seen.set(key, rank + 1)

    // Le fichier est trié du plus récent au plus ancien.
    if (closingBalances[account] === undefined && row[COL.valueDate] === bookedOn) {
      closingBalances[account] = parseDecimalAmount(row[COL.balance])
    }

    return {
      id: `${key}:${rank}`,
      account,
      bookedOn,
      date: effectiveDate,
      budgetMonth: budgetMonthOf(effectiveDate, isSalary),
      amount,
      kind,
      flow: BOURSO_INTERNAL_PARENTS.includes(parentCategory) ? 'internal' : 'external',
      label: displayLabel(rawLabel, row[COL.suggested], name),
      rawLabel,
      isSalary,
      bankCategory: category,
      bankParentCategory: parentCategory,
      accountNumber,
    }
  })

  const dates = transactions.map((t) => t.bookedOn).sort()
  return {
    bank: 'boursobank',
    accounts,
    transactions,
    from: dates[0] ?? '',
    to: dates[dates.length - 1] ?? '',
    balanceCheck: checkBalances(rows),
    closingBalances,
  }
}

const CARD = /^(CARTE|AVOIR|RETRAIT DAB) (\d{2})\/(\d{2})\/(\d{2}) (.*?)(?: CB\*\d+)?$/

export function readLabel(raw: string): { kind: TxKind; name: string; date?: string } {
  const card = CARD.exec(raw)
  if (card) {
    const [, prefix, dd, mm, yy, name] = card
    return {
      kind: prefix === 'RETRAIT DAB' ? 'withdrawal' : 'card',
      name: prefix === 'RETRAIT DAB' ? `Retrait ${name}` : name,
      date: `20${yy}-${mm}-${dd}`,
    }
  }
  // Paiement entre particuliers passé par la carte (Lydia…).
  const cardTransfer = /^TDF EMIS VIA CB (\d{2})\/(\d{2})\/(\d{2}) (.*?)(?: CB\*\d+)?$/.exec(raw)
  if (cardTransfer) {
    const [, dd, mm, yy, name] = cardTransfer
    return { kind: 'transfer', name, date: `20${yy}-${mm}-${dd}` }
  }
  const debit = /^PRLV SEPA (.*)$/.exec(raw)
  if (debit) return { kind: 'directDebit', name: debit[1] }
  const transfer = /^VIR (?:INST |SEPA )?(.*)$/.exec(raw)
  if (transfer) return { kind: 'transfer', name: transfer[1] }
  return { kind: 'other', name: raw }
}

/** Le libellé suggéré est utile sauf quand Bourso se contente de recopier le libellé brut. */
function displayLabel(raw: string, suggested: string, name: string): string {
  if (!suggested || suggested.toLowerCase() === raw.toLowerCase()) return name
  // « Pluxee » masque le vrai marchand : on garde « Pluxee*MONOPRIX B ».
  if (name.toLowerCase().startsWith(`${suggested.toLowerCase()}*`)) return name
  return suggested
}

/**
 * Vérifie que la colonne 6 est bien le montant : d'un jour à l'autre, le solde
 * comptable doit avancer de la somme des montants. Le solde affiché est celui
 * de la date de valeur, on ne retient donc que les lignes où elle égale la date d'opération.
 */
function checkBalances(rows: string[][]): BalanceCheck {
  const byAccount = new Map<string, Map<string, { sum: number; balance?: number }>>()
  for (const row of rows) {
    const days = byAccount.get(row[COL.accountNumber]) ?? new Map()
    byAccount.set(row[COL.accountNumber], days)
    const day = days.get(row[COL.bookedOn]) ?? { sum: 0 }
    days.set(row[COL.bookedOn], day)
    day.sum += parseFrenchAmount(row[COL.amount])
    if (row[COL.valueDate] === row[COL.bookedOn]) {
      day.balance = parseDecimalAmount(row[COL.balance])
    }
  }

  const result: BalanceCheck = { checkedDays: 0, mismatches: [] }
  for (const days of byAccount.values()) {
    let previous: number | undefined
    let pending = 0
    for (const date of [...days.keys()].sort()) {
      const day = days.get(date)!
      pending += day.sum
      if (day.balance === undefined) continue
      if (previous !== undefined) {
        result.checkedDays++
        if (previous + pending !== day.balance) result.mismatches.push(date)
      }
      previous = day.balance
      pending = 0
    }
  }
  return result
}
