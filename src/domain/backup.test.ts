import { describe, expect, it } from 'vitest'
import { buildBackup, parseBackup } from './backup'
import { buildTransactionsCsv } from './exportCsv'
import { DEFAULT_SETTINGS } from './settings'
import type { Transaction } from './types'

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
  const lines = buildTransactionsCsv(transactions, DEFAULT_SETTINGS, new Set(['a'])).split('\r\n')

  it('trie par date, avec virgule décimale et catégorie', () => {
    expect(lines[0]).toBe('﻿Date;Mois budgétaire;Compte;Libellé;Montant;Catégorie;Dépense prévue;Flux;Exceptionnelle')
    expect(lines[1]).toBe('2026-09-01;2026-09;BoursoBank;EMPLOYEUR;2500,00;Salaire;;Externe;')
    expect(lines[2]).toBe('2026-09-10;2026-09;BoursoBank;IKEA;-76,08;Logement;;Externe;Oui')
  })

  it('protège les séparateurs et neutralise les formules', () => {
    expect(lines[3]).toBe("2026-09-28;2026-09;BoursoBank;'=SOMME(A1);250,00;;;Interne;")
    expect(lines[4]).toBe('2026-09-30;2026-09;BoursoBank;"Bouygues; ""box""";-7,99;Abonnements et services;Box et mobile;Externe;')
  })
})

describe('sauvegarde', () => {
  const settings = { ...DEFAULT_SETTINGS, assignments: { a: 'shopping' } }

  it('se restaure à l\'identique', () => {
    const backup = buildBackup(ledger, settings, new Date('2026-09-30T12:00:00Z'))
    expect(backup).toMatchObject({ app: 'budgette', exportedAt: '2026-09-30T12:00:00.000Z' })
    const restored = parseBackup(JSON.stringify(backup))
    expect(restored.ledger).toEqual(ledger)
    expect(restored.settings).toEqual(settings)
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

  it('met à niveau des réglages d\'un ancien format', () => {
    const old = { ...buildBackup(ledger, settings, new Date()), settingsVersion: 2, settings: { startMonth: '2026-11', targetHistory: [] } }
    const restored = parseBackup(JSON.stringify(old))
    expect(restored.settings.startMonth).toBe('2026-11')
    expect(restored.settings.categories).toEqual(DEFAULT_SETTINGS.categories)
  })
})
