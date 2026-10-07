import { describe, expect, it } from 'vitest'
import { buildBackup, parseBackup } from './backup'
import { buildTransactionsCsv } from './exportCsv'
import type { Transaction } from './types'
import { TEST_SETTINGS } from './testSettings'

const tx = (id: string, over: Partial<Transaction>): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: '2026-09-10',
  date: '2026-09-10',
  budgetMonth: '2026-09',
  amount: -1000,
  kind: 'card',
  flow: 'external',
  label: id,
  rawLabel: id,
  isSalary: false,
  ...over,
})

const transactions = [
  tx('b', { label: 'Bouygues; "box"', rawLabel: 'PRLV SEPA BOUYGUES TELECOM', amount: -799, date: '2026-09-30' }),
  tx('a', { label: 'IKEA', rawLabel: 'CARTE IKEA', amount: -7608 }),
  tx('s', { label: 'EMPLOYEUR', isSalary: true, amount: 250000, kind: 'transfer', date: '2026-09-01' }),
  tx('i', { label: '=SOMME(A1)', flow: 'internal', kind: 'transfer', amount: 25000, date: '2026-09-28' }),
]
const ledger = { transactions, imports: [], closingBalances: { bourso: { amount: -1779, asOf: '2026-09-30' } }, exceptionalIds: ['a'] }

describe('export CSV', () => {
  const lines = buildTransactionsCsv(transactions, { ...TEST_SETTINGS, assignments: { a: 'housing', s: 'salary' } }, new Set(['a'])).split('\r\n')

  it('trie par date, avec virgule décimale et catégorie', () => {
    expect(lines[0]).toBe('﻿Date;Mois budgétaire;Compte;Libellé;Montant;Catégorie;Dépense prévue;Flux;Exceptionnelle;Libellé du relevé;Description')
    expect(lines[1]).toBe('2026-09-01;2026-09;BoursoBank;EMPLOYEUR;2500,00;Salaire;;Externe;;;')
    expect(lines[2]).toBe('2026-09-10;2026-09;BoursoBank;IKEA;-76,08;Logement;;Externe;Oui;;')
  })

  it('protège les séparateurs et neutralise les formules', () => {
    expect(lines[3]).toBe("2026-09-28;2026-09;BoursoBank;'=SOMME(A1);250,00;Virement interne;;Interne;;;")
    expect(lines[4]).toBe('2026-09-30;2026-09;BoursoBank;"Bouygues; ""box""";-7,99;Abonnements et télécoms;Box et mobile;Externe;;;')
  })

  it('montre le libellé choisi, et à côté celui du relevé et la description', () => {
    const named = { ...transactions[1], customLabel: 'Ikea', description: 'meubles' }
    const [, row] = buildTransactionsCsv([named], TEST_SETTINGS, new Set()).split('\r\n')
    expect(row).toBe('2026-09-10;2026-09;BoursoBank;Ikea;-76,08;Divers;;Externe;;IKEA;meubles')
  })
})

describe('sauvegarde', () => {
  const settings = { ...TEST_SETTINGS, assignments: { a: 'shopping' } }

  it('se restaure à l\'identique', () => {
    const backup = buildBackup(ledger, settings, new Date('2026-09-30T12:00:00Z'))
    expect(backup).toMatchObject({ app: 'budgette', exportedAt: '2026-09-30T12:00:00.000Z' })
    const restored = parseBackup(JSON.stringify(backup))
    expect(restored.ledger).toEqual({ ...ledger, naming: [] })
    expect(restored.settings).toEqual(settings)
  })

  it('sauvegarde les libellés choisis à part des opérations', () => {
    const named = { ...ledger, transactions: [{ ...transactions[1], customLabel: 'Ikea', description: 'meubles' }, transactions[0]] }
    const restored = parseBackup(JSON.stringify(buildBackup(named, settings, new Date())))
    expect(restored.ledger.transactions).toEqual([transactions[1], transactions[0]])
    expect(restored.ledger.naming).toEqual([{ txId: 'a', label: 'Ikea', description: 'meubles' }])
  })

  it('ne contient ni clé API ni fonctions du store', () => {
    const withExtras = { ...settings, apiKey: 'secret', assign: () => {} } as typeof settings
    const json = JSON.stringify(buildBackup(ledger, withExtras, new Date()))
    expect(json).not.toContain('secret')
    expect(json).not.toContain('apiKey')
  })

  it('refuse un fichier étranger ou corrompu', () => {
    expect(() => parseBackup('pas du json')).toThrow('JSON illisible')
    expect(() => parseBackup('{"app":"autre"}')).toThrow("n'est pas une sauvegarde")
    expect(() => parseBackup(JSON.stringify({ app: 'budgette', ledger: { transactions: [{ id: 1 }] }, settings: {} }))).toThrow("n'est pas une sauvegarde")
    expect(() => parseBackup(JSON.stringify({ ...buildBackup(ledger, settings, new Date()), version: 2 }))).toThrow('plus récente')
  })

  it('refuse un ancien format plutôt que de remettre les réglages à zéro', () => {
    const old = { ...buildBackup(ledger, settings, new Date()), settingsVersion: 2, settings: { startMonth: '2026-11', targetHistory: [] } }
    expect(() => parseBackup(JSON.stringify(old))).toThrow('trop ancien')
  })
})
