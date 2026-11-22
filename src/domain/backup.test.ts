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
  tx('b', { label: 'Bouygues; "box"', rawLabel: 'PRLV SEPA BOUYGUES', amount: -799, date: '2026-09-30' }),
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
    expect(row).toBe('2026-09-10;2026-09;BoursoBank;Ikea;-76,08;Logement;;Externe;;IKEA;meubles')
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

  it('préserve bankName et aspsp sur les comptes hors registre', () => {
    const withCustomBank = {
      ...settings,
      accounts: [
        ...(settings.accounts ?? []),
        {
          id: 'ca-1',
          bank: 'credit-agricole',
          bankName: 'Crédit Agricole',
          aspsp: { name: 'Crédit Agricole', country: 'FR' },
          type: 'current' as const,
          name: 'Compte joint',
        },
      ],
    }
    const restored = parseBackup(JSON.stringify(buildBackup(ledger, withCustomBank, new Date('2026-09-30T12:00:00Z'))))
    expect(restored.settings.accounts?.find((a) => a.id === 'ca-1')).toEqual({
      id: 'ca-1',
      bank: 'credit-agricole',
      bankName: 'Crédit Agricole',
      aspsp: { name: 'Crédit Agricole', country: 'FR' },
      type: 'current',
      name: 'Compte joint',
    })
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

  it('ignore silencieusement les anciens champs morts d’une sauvegarde prise avant la normalisation', () => {
    const base = buildBackup(ledger, settings, new Date('2026-09-30T12:00:00Z'))
    const prePhase1 = {
      ...base,
      ledger: {
        ...base.ledger,
        transactions: base.ledger.transactions.map((t) => (t.id === 'i' ? { ...t, flow: 'self' } : t)),
      },
      settings: {
        ...base.settings,
        startMonth: '2026-01',
        tranches: { amount: 50000, months: ['2026-02'] },
        onboardingStep: 'done',
        reviewDismissed: ['2026-08'],
        categories: base.settings.categories.map((c) =>
          c.id === 'salary'
            ? { ...c, builtin: true, nature: 'salary', plannedId: 'salary' }
            : { ...c, builtin: true },
        ),
        planned: base.settings.planned.map((p) => ({ ...p, payments: 12 })),
        targetHistory: base.settings.targetHistory.map((h) => ({
          ...h,
          targets: {
            ...h.targets,
            salary: 250000,
            envelope: 40000,
            envelopeGroceries: 25000,
            dca: 30000,
            livretProvision: 20000,
          },
        })),
        projection: { annualRate: 0.05, years: 10, peaValue: null },
      },
    }
    const restored = parseBackup(JSON.stringify(prePhase1))
    expect(restored.ledger.transactions.find((t) => t.id === 'i')?.flow).toBe('internal')
    expect(restored.settings).not.toHaveProperty('startMonth')
    expect(restored.settings).not.toHaveProperty('tranches')
    expect(restored.settings).not.toHaveProperty('onboardingStep')
    expect(restored.settings).not.toHaveProperty('reviewDismissed')
    expect(restored.settings.categories.find((c) => c.id === 'salary')).toEqual({
      id: 'salary',
      name: 'Salaire',
      nature: 'income',
    })
    expect(restored.settings.planned.every((p) => !('payments' in p))).toBe(true)
    const firstTargets = restored.settings.targetHistory[0].targets
    expect(firstTargets).not.toHaveProperty('salary')
    expect(firstTargets).not.toHaveProperty('envelope')
    expect(firstTargets).not.toHaveProperty('envelopeGroceries')
    expect(firstTargets).not.toHaveProperty('dca')
    expect(firstTargets).not.toHaveProperty('livretProvision')
    expect(restored.settings.projection.peaOpening).toBe(0)
  })
})
