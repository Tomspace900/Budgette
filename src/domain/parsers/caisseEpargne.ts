import { budgetMonthOf } from '../budgetMonth'
import { parseCsv } from '../csv'
import { parseFrenchAmount } from '../money'
import type { ParsedFile, Transaction, TxKind } from '../types'

const REQUIRED = [
  'Date de comptabilisation',
  'Libelle simplifie',
  'Libelle operation',
  'Informations complementaires',
  'Type operation',
  'Categorie',
  'Sous categorie',
  'Debit',
  'Credit',
  'Date operation',
] as const

export function isCaisseEpargneCsv(text: string): boolean {
  return /^﻿?"?Date de comptabilisation"?;/.test(text)
}

/**
 * Un export couvre un seul compte, dont le numéro n'est que dans le nom du fichier
 * (`<compte>_<JJMMAAAA>_<JJMMAAAA>.csv`). Pas de colonne de solde.
 */
export function parseCaisseEpargne(text: string, fileName = ''): ParsedFile {
  const [header, ...rows] = parseCsv(text, ';')
  const col = Object.fromEntries(REQUIRED.map((name) => [name, header?.indexOf(name) ?? -1])) as Record<
    (typeof REQUIRED)[number],
    number
  >
  const missing = REQUIRED.filter((name) => col[name] === -1)
  if (missing.length > 0) {
    throw new Error(`Export Caisse d'Épargne : colonnes manquantes (${missing.join(', ')}).`)
  }
  const accountNumber = /^(\d{5,})_\d{8}_\d{8}/.exec(fileName)?.[1]
  const account = accountNumber ? `caisseepargne:${accountNumber}` : 'ce'
  const referenceCol = header?.indexOf('Reference') ?? -1

  const seen = new Map<string, number>()
  const transactions = rows.map((row, i): Transaction => {
    const line = i + 2
    const bookedOn = isoDate(row[col['Date de comptabilisation']], line)
    const debit = row[col.Debit]?.trim() ?? ''
    const credit = row[col.Credit]?.trim() ?? ''
    if ((debit === '') === (credit === '')) {
      throw new Error(`Export Caisse d'Épargne : ligne ${line} sans montant unique (débit ou crédit).`)
    }
    const amount = parseFrenchAmount(debit || credit)
    const rawLabel = row[col['Libelle operation']]
    const type = row[col['Type operation']]
    const kind = kindOf(type, rawLabel)
    const date = row[col['Date operation']] ? isoDate(row[col['Date operation']], line) : bookedOn

    // Aucune clé unique dans l'export : même construction que BoursoBank, sans le numéro de
    // compte, qui dépend du nom du fichier.
    const key = `ce:${bookedOn}:${amount}:${rawLabel}`
    const rank = seen.get(key) ?? 0
    seen.set(key, rank + 1)

    return {
      id: `${key}:${rank}`,
      account,
      bookedOn,
      date,
      budgetMonth: budgetMonthOf(date, false),
      amount,
      kind,
      flow: 'external',
      label: cleanLabel(row[col['Libelle simplifie']] || rawLabel),
      rawLabel,
      note: noteOf(row[col['Informations complementaires']], row[referenceCol]),
      isSalary: false,
      bankCategory: bankCategory(row[col['Sous categorie']]),
      bankParentCategory: bankCategory(row[col.Categorie]),
      bankType: type || undefined,
      accountNumber,
    }
  })

  const dates = transactions.map((t) => t.bookedOn).sort()
  return {
    bank: 'caisseepargne',
    accounts:
      transactions.length > 0
        ? [{ id: account, bank: 'caisseepargne', type: 'current', name: "Caisse d'Épargne", number: accountNumber }]
        : [],
    transactions,
    from: dates[0] ?? '',
    to: dates[dates.length - 1] ?? '',
    closingBalances: {},
  }
}

/** « 27/08/2026 » → « 2026-08-27 » */
function isoDate(raw: string, line: number): string {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw?.trim() ?? '')
  if (!match) throw new Error(`Export Caisse d'Épargne : date illisible ligne ${line} (« ${raw} »).`)
  const [, dd, mm, yyyy] = match
  return `${yyyy}-${mm}-${dd}`
}

export function kindOf(type: string, rawLabel: string): TxKind {
  const t = type
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
  if (t.includes('retrait') || /^RETRAIT/.test(rawLabel)) return 'withdrawal'
  if (t.includes('carte')) return 'card'
  if (t.includes('prelevement')) return 'directDebit'
  if (t.includes('virement')) return 'transfer'
  if (t.includes('interet')) return 'interest'
  // Type absent ou inconnu : le préfixe du libellé suffit.
  if (/^CB /.test(rawLabel)) return 'card'
  if (/^PRLV /.test(rawLabel)) return 'directDebit'
  if (/^VIR /.test(rawLabel)) return 'transfer'
  return 'other'
}

/** « CB EASYJET AIR KD4 FACT 120826 » → « EASYJET AIR KD4 », « VIR SEPA DUPONT » → « DUPONT » */
export function cleanLabel(label: string): string {
  const name = label
    .replace(/^(CB|PRLV SEPA|PRLV|VIR SEPA|VIR INST|VIR)\s+/, '')
    .replace(/\s+FACT\s+\d{6}$/, '')
    .replace(/\s+/g, ' ')
    .trim()
  return name || label.trim()
}

/**
 * Motif du virement, sans le tiret final ni la répétition « motif-motif ». Pour un prélèvement,
 * le champ ne fait que recopier la référence : on l'écarte.
 */
function noteOf(raw: string | undefined, reference: string | undefined): string | undefined {
  let text = (raw ?? '').trim().replace(/-+$/, '').trim()
  const half = (text.length - 1) / 2
  if (Number.isInteger(half) && text[half] === '-' && text.slice(0, half) === text.slice(half + 1)) {
    text = text.slice(0, half)
  }
  return text === '' || text === reference?.trim() ? undefined : text
}

/** « A categoriser - … », « Virement recu - a categoriser » : la banque n'a rien proposé. */
function bankCategory(raw: string | undefined): string | undefined {
  const value = raw?.trim() ?? ''
  return value === '' || /a categoriser/i.test(value) ? undefined : value
}
