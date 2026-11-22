/// <reference types="vite/client" />
// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { describe, expect, it } from 'vitest'
import { txRef } from '../src/domain/ai/refs'
import { computeMonth } from '../src/domain/budget'
import { DEFAULT_SETTINGS, EMPTY_TARGETS, type Settings, withAccountRules } from '../src/domain/settings'
import type { Transaction } from '../src/domain/types'
import { api, internal } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')

const tx = (id: string, over: Partial<Transaction> = {}): Transaction => ({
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

const file = (transactions: Transaction[], fileName = 'export.csv') => ({
  fileName,
  bank: 'boursobank' as const,
  accounts: ['bourso' as const],
  from: '2026-09-01',
  to: '2026-09-30',
  transactions,
  closingBalances: [{ account: 'bourso' as const, amount: -1779, asOf: '2026-09-30' }],
})

/** Un propriétaire connecté, et un second compte qui ne l'est pas. */
async function setup() {
  const t = convexTest(schema, modules)
  const [ownerId, otherId] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'moi@example.com' }),
    await ctx.db.insert('users', { email: 'autre@example.com' }),
  ])
  return {
    t,
    owner: t.withIdentity({ subject: `${ownerId}|session` }),
    other: t.withIdentity({ subject: `${otherId}|session` }),
  }
}

describe('relevés', () => {
  it('importe, puis un réimport ne crée aucun doublon', async () => {
    const { owner } = await setup()
    expect(await owner.mutation(api.ledger.importFile, file([tx('a'), tx('b')]))).toEqual({ added: 2, duplicates: 0 })
    expect(await owner.mutation(api.ledger.importFile, file([tx('b'), tx('c')]))).toEqual({ added: 1, duplicates: 1 })
    const { transactions: all } = await owner.query(api.ledger.exportAll, {})
    expect(all.map((t) => t.id).sort()).toEqual(['a', 'b', 'c'])
    const meta = await owner.query(api.ledger.meta, {})
    expect(meta.imports).toHaveLength(2)
    expect(meta.balances).toEqual([{ account: 'bourso', amount: -1779, asOf: '2026-09-30' }])
  })

  it('le dernier export fait foi pour une opération déjà connue', async () => {
    const { owner } = await setup()
    await owner.mutation(api.ledger.importFile, file([tx('a', { label: 'Ancien' })]))
    await owner.mutation(api.ledger.importFile, file([tx('a', { label: 'Nouveau' })]))
    expect((await owner.query(api.ledger.exportAll, {})).transactions[0].label).toBe('Nouveau')
  })

  it('requalifie les flux entre comptes à chaque import (fenêtre ±3j)', async () => {
    const { owner } = await setup()
    const out = tx('b:1', { kind: 'transfer', amount: -30000, label: 'DUPONT Camille', rawLabel: 'VIR SEPA DUPONT Camille', accountNumber: '00012345678', bookedOn: '2026-09-02', date: '2026-09-02' })
    await owner.mutation(api.ledger.importFile, file([out]))
    expect((await owner.query(api.ledger.exportAll, {})).transactions[0].flow).toBe('external')

    const inbound = tx('tr:1', { account: 'tr', kind: 'transfer', amount: 30000, bankType: 'TRANSFER_INBOUND', counterpartyName: 'M DUPONT CAMILLE', counterpartyIban: 'FR7612345000010001234567801', bookedOn: '2026-09-05', date: '2026-09-05' })
    await owner.mutation(api.ledger.importFile, { ...file([inbound], 'tr.csv'), bank: 'traderepublic', accounts: ['tr'], closingBalances: [] })
    const byId = new Map((await owner.query(api.ledger.exportAll, {})).transactions.map((t) => [t.id, t]))
    expect(byId.get('b:1')).toMatchObject({ flow: 'internal', pairedWith: 'tr:1' })
    expect(byId.get('tr:1')).toMatchObject({ flow: 'internal', pairedWith: 'b:1' })
  })

  it('ne rapproche pas deux virements séparés de plus de 3 jours', async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.setOwnerNames, { ownerNames: ['Camille Dupont'] })
    const out = tx('b:far', { kind: 'transfer', amount: -20000, label: 'DUPONT Camille', bookedOn: '2026-09-01', date: '2026-09-01' })
    const inbound = tx('ce:far', { account: 'ce', kind: 'transfer', amount: 20000, label: 'VIREMENT', bookedOn: '2026-09-06', date: '2026-09-06' })
    await owner.mutation(api.ledger.importFile, file([out, inbound]))
    const byId = new Map((await owner.query(api.ledger.exportAll, {})).transactions.map((t) => [t.id, t]))
    expect(byId.get('b:far')?.pairedWith).toBeUndefined()
    expect(byId.get('ce:far')?.flow).toBe('external')
  })

  it('mes noms enregistrés requalifient les virements déjà importés', async () => {
    const { owner } = await setup()
    const out = tx('b:2', { kind: 'transfer', amount: -15000, label: 'DUPONT Camille', bookedOn: '2026-09-10', date: '2026-09-10' })
    const inbound = tx('ce:2', { account: 'ce', kind: 'transfer', amount: 15000, label: 'M DUPONT CAMILLE', bookedOn: '2026-09-11', date: '2026-09-11' })
    await owner.mutation(api.ledger.importFile, file([out, inbound]))
    expect((await owner.query(api.ledger.exportAll, {})).transactions.map((t) => t.flow)).toEqual(['external', 'external'])

    await owner.mutation(api.settings.setOwnerNames, { ownerNames: ['Camille Dupont'] })
    const byId = new Map((await owner.query(api.ledger.exportAll, {})).transactions.map((t) => [t.id, t]))
    expect(byId.get('b:2')).toMatchObject({ flow: 'internal', pairedWith: 'ce:2' })
    expect(byId.get('ce:2')).toMatchObject({ flow: 'internal', pairedWith: 'b:2' })

    await owner.mutation(api.settings.setOwnerNames, { ownerNames: [] })
    expect((await owner.query(api.ledger.exportAll, {})).transactions.map((t) => t.flow)).toEqual(['external', 'external'])
  })

  it('un solde plus ancien ne remplace pas un solde plus récent', async () => {
    const { owner } = await setup()
    await owner.mutation(api.ledger.importFile, file([tx('a')]))
    await owner.mutation(api.ledger.importFile, { ...file([tx('b')]), closingBalances: [{ account: 'bourso', amount: 5000, asOf: '2026-08-31' }] })
    expect((await owner.query(api.ledger.meta, {})).balances[0].amount).toBe(-1779)
  })
})

describe('annotations', () => {
  it('survivent au réimport des relevés', async () => {
    const { owner } = await setup()
    await owner.mutation(api.ledger.importFile, file([tx('a')]))
    await owner.mutation(api.annotations.assign, { txId: 'a', categoryId: 'shopping', fromAi: true })
    await owner.mutation(api.annotations.setExceptional, { txId: 'a', exceptional: true })
    expect(await owner.query(api.annotations.list, {})).toEqual([
      { txId: 'a', assignment: 'shopping', exceptional: true, aiAccepted: true },
    ])
  })

  it('une annotation vidée disparaît', async () => {
    const { owner } = await setup()
    await owner.mutation(api.annotations.assign, { txId: 'a', categoryId: 'shopping' })
    await owner.mutation(api.annotations.setExceptional, { txId: 'b', exceptional: true })
    await owner.mutation(api.annotations.assign, { txId: 'a', categoryId: null })
    expect(await owner.query(api.annotations.list, {})).toEqual([{ txId: 'b', exceptional: true }])
  })

  it('retire les classements visant une cible supprimée', async () => {
    const { owner } = await setup()
    await owner.mutation(api.annotations.assign, { txId: 'a', categoryId: 'shopping' })
    await owner.mutation(api.annotations.assign, { txId: 'b', categoryId: 'travel' })
    await owner.mutation(api.annotations.setExceptional, { txId: 'b', exceptional: true })
    await owner.mutation(api.annotations.clearChoices, { field: 'category', id: 'shopping' })
    expect(await owner.query(api.annotations.list, {})).toEqual([{ txId: 'b', assignment: 'travel', exceptional: true }])
  })

  it('une dépense prévue retirée à la main reste un choix, jusqu\'au retour aux règles', async () => {
    const { owner } = await setup()
    await owner.mutation(api.annotations.linkPlanned, { txId: 'a', plannedId: '' })
    await owner.mutation(api.annotations.linkPlanned, { txId: 'b', plannedId: 'rent' })
    expect(await owner.query(api.annotations.list, {})).toEqual([
      { txId: 'a', planned: '' },
      { txId: 'b', planned: 'rent' },
    ])
    await owner.mutation(api.annotations.clearChoices, { field: 'planned', id: 'rent' })
    await owner.mutation(api.annotations.linkPlanned, { txId: 'a', plannedId: null })
    expect(await owner.query(api.annotations.list, {})).toEqual([])
  })
})

describe('libellés choisis', () => {
  it('se posent, se corrigent et s’effacent ; une annotation vidée disparaît', async () => {
    const { owner } = await setup()
    await owner.mutation(api.ledger.importFile, file([tx('a')]))
    await owner.mutation(api.annotations.name, { txId: 'a', label: '  Le   Bistrot ', description: 'restaurant' })
    expect(await owner.query(api.annotations.list, {})).toEqual([{ txId: 'a', label: 'Le Bistrot', description: 'restaurant' }])
    // Absent : inchangé.
    await owner.mutation(api.annotations.name, { txId: 'a', description: 'bistrot de quartier' })
    expect(await owner.query(api.annotations.list, {})).toEqual([{ txId: 'a', label: 'Le Bistrot', description: 'bistrot de quartier' }])
    await owner.mutation(api.annotations.name, { txId: 'a', label: null, description: '' })
    expect(await owner.query(api.annotations.list, {})).toEqual([])
  })

  it('se posent sur plusieurs opérations à la fois, et s’annulent de même', async () => {
    const { owner } = await setup()
    await owner.mutation(api.ledger.importFile, file([tx('a'), tx('b')]))
    await owner.mutation(api.annotations.nameMany, {
      items: [
        { txId: 'a', label: 'Steam', description: 'jeux vidéo' },
        { txId: 'b', description: 'restaurant' },
      ],
    })
    expect((await owner.query(api.annotations.list, {})).sort((x, y) => x.txId.localeCompare(y.txId))).toEqual([
      { txId: 'a', label: 'Steam', description: 'jeux vidéo' },
      { txId: 'b', description: 'restaurant' },
    ])
    await owner.mutation(api.annotations.nameMany, {
      items: [
        { txId: 'a', label: null, description: null },
        { txId: 'b', label: null, description: null },
      ],
    })
    expect(await owner.query(api.annotations.list, {})).toEqual([])
  })

  it('refuse un autre compte', async () => {
    const { other } = await setup()
    await expect(other.mutation(api.annotations.name, { txId: 'a', label: 'X' })).rejects.toThrow()
    await expect(other.mutation(api.annotations.nameMany, { items: [{ txId: 'a', label: 'X' }] })).rejects.toThrow()
  })
})

describe('sauvegarde', () => {
  it('la restauration remplace relevés et annotations', async () => {
    const { owner } = await setup()
    await owner.mutation(api.ledger.importFile, file([tx('old')]))
    await owner.mutation(api.annotations.assign, { txId: 'old', categoryId: 'shopping' })
    await owner.mutation(api.ledger.restore, {
      transactions: [tx('a'), tx('b')],
      closingBalances: [],
      exceptionalIds: ['a'],
      assignments: [
        { txId: 'a', categoryId: 'travel' },
        { txId: 'b', categoryId: 'outings' },
      ],
      plannedLinks: [
        { txId: 'a', plannedId: 'rent' },
        { txId: 'c', plannedId: '' },
      ],
      naming: [{ txId: 'b', label: 'Le Bistrot', description: 'restaurant' }],
    })
    expect((await owner.query(api.ledger.exportAll, {})).transactions.map((t) => t.id).sort()).toEqual(['a', 'b'])
    expect((await owner.query(api.ledger.meta, {})).imports).toEqual([])
    const annotations = await owner.query(api.annotations.list, {})
    expect(annotations.sort((x, y) => x.txId.localeCompare(y.txId))).toEqual([
      { txId: 'a', assignment: 'travel', planned: 'rent', exceptional: true },
      { txId: 'b', assignment: 'outings', label: 'Le Bistrot', description: 'restaurant' },
      { txId: 'c', planned: '' },
    ])
  })
})

describe('sauvegarde, libellés accentués', () => {
  it('restaure les choix posés sur une opération dont l’identifiant porte un accent', async () => {
    const { owner } = await setup()
    const id = 'b:00012345678:2026-09-10:-1000:CARTE 09/09/26 CAFÉ DUPONT:0'
    await owner.mutation(api.ledger.restore, {
      transactions: [tx(id)],
      closingBalances: [],
      exceptionalIds: [],
      assignments: [{ txId: id, categoryId: 'outings' }],
      plannedLinks: [{ txId: id, plannedId: '' }],
      smoothing: [{ txId: id, months: 12 }],
    })
    expect(await owner.query(api.annotations.list, {})).toEqual([{ txId: id, assignment: 'outings', planned: '', smoothMonths: 12 }])
  })
})

describe('résumés mensuels et requêtes ciblées', () => {
  it('monthSummaries correspond exactement à computeMonth (lissées, annuelles, exceptionnelles, saveback)', async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.addAccount, { id: 'bourso', bank: 'boursobank', type: 'current', name: 'Bourso' })
    await owner.mutation(api.settings.addBudgetLine, { id: 'assurance', kind: 'planned', name: 'Assurance', period: 'yearly' })
    await owner.mutation(api.settings.setTargets, {
      from: '2026-01',
      targets: {
        ...EMPTY_TARGETS,
        incomes: { salary: 250_000 },
        envelopes: { essential: 30_000, pleasure: 20_000 },
        goals: { livret: 25_000 },
        planned: { assurance: 24_000 },
        parts: DEFAULT_SETTINGS.targetHistory[0].targets.parts,
        defaultEnvelope: 'pleasure',
      },
    })

    const txs: Transaction[] = [
      tx('sal-1', { date: '2026-01-28', bookedOn: '2026-01-28', budgetMonth: '2026-02', amount: 250_000, kind: 'transfer', label: 'ACME' }),
      tx('assur', { date: '2026-01-10', bookedOn: '2026-01-10', budgetMonth: '2026-01', amount: -24_000, label: 'MAIF' }),
      tx('ordi', { date: '2026-01-15', bookedOn: '2026-01-15', budgetMonth: '2026-01', amount: -120_000, label: 'APPLE' }),
      tx('exc-1', { date: '2026-02-05', bookedOn: '2026-02-05', budgetMonth: '2026-02', amount: -50_000, label: 'CAUTION' }),
      tx('food-2', { date: '2026-02-12', bookedOn: '2026-02-12', budgetMonth: '2026-02', amount: -4_500, label: 'CARREFOUR' }),
      tx('sb-2', { date: '2026-02-20', bookedOn: '2026-02-20', budgetMonth: '2026-02', amount: 1_500, bankType: 'SAVEBACK', label: 'Saveback' }),
    ]
    await owner.mutation(api.ledger.importFile, file(txs))
    await owner.mutation(api.annotations.assign, { txId: 'sal-1', categoryId: 'salary' })
    await owner.mutation(api.annotations.linkPlanned, { txId: 'sal-1', plannedId: 'salary' })
    await owner.mutation(api.annotations.assign, { txId: 'assur', categoryId: 'housing' })
    await owner.mutation(api.annotations.linkPlanned, { txId: 'assur', plannedId: 'assurance' })
    await owner.mutation(api.annotations.assign, { txId: 'ordi', categoryId: 'shopping' })
    await owner.mutation(api.annotations.setSmoothing, { txId: 'ordi', months: 12 })
    await owner.mutation(api.annotations.assign, { txId: 'exc-1', categoryId: 'housing' })
    await owner.mutation(api.annotations.setExceptional, { txId: 'exc-1', exceptional: true })
    await owner.mutation(api.annotations.assign, { txId: 'food-2', categoryId: 'groceries' })

    const [meta, exported, stored] = await Promise.all([
      owner.query(api.ledger.meta, {}),
      owner.query(api.ledger.exportAll, {}),
      owner.query(api.settings.get, {}),
    ])
    const settings: Settings = {
      ...(stored ?? DEFAULT_SETTINGS),
      ...withAccountRules(stored ?? DEFAULT_SETTINGS),
      assignments: Object.fromEntries(exported.annotations.flatMap((a) => (a.assignment ? [[a.txId, a.assignment]] : []))),
      plannedLinks: Object.fromEntries(exported.annotations.flatMap((a) => (a.planned !== undefined ? [[a.txId, a.planned]] : []))),
      smoothing: Object.fromEntries(exported.annotations.flatMap((a) => (a.smoothMonths !== undefined ? [[a.txId, a.smoothMonths]] : []))),
    }
    const excSet = new Set(exported.annotations.filter((a) => a.exceptional).map((a) => a.txId))

    expect(meta.monthSummaries.map((s) => s.month)).toEqual(['2026-01', '2026-02'])
    for (const summary of meta.monthSummaries) {
      const expected = computeMonth(exported.transactions, summary.month, settings, excSet)
      const expLines = expected.lines.filter((l) => l.group === 'expense')
      expect(summary.cushionLeft).toBe(expected.cushion.left)
      expect(summary.spent).toBe(expLines.reduce((s, l) => s + l.actual, 0))
      expect(summary.budget).toBe(expLines.reduce((s, l) => s + l.target, 0))
      expect(summary.expectedIncome).toBe(expected.realSavings.expectedIncome)
      expect(summary.otherIncomeTotal).toBe(expected.realSavings.otherIncome.total)
      expect(summary.realSavingsNet).toBe(expected.realSavings.net)
      expect(summary.exceptionalTotal).toBe(expected.exceptional.total)
      expect(summary.saveback).toBe(expected.saveback)
    }

    // monthView de février inclut la lissée et l'annuelle de janvier + l'exceptionnelle YTD.
    const feb = await owner.query(api.ledger.monthView, { month: '2026-02' })
    const febIds = new Set(feb.transactions.map((t) => t.id))
    expect(febIds.has('food-2')).toBe(true)
    expect(febIds.has('ordi')).toBe(true)
    expect(febIds.has('assur')).toBe(true)
    expect(feb.ytdExceptional.map((t) => t.id)).toEqual(['exc-1'])
  })

  it('search et quickSearch préservent le DSL (accents, libellé choisi, montants, cat:, compte:, mois)', async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.addAccount, { id: 'bourso', bank: 'boursobank', type: 'current', name: 'Bourso' })
    await owner.mutation(api.ledger.importFile, file([
      tx('cafe', { date: '2026-03-10', bookedOn: '2026-03-10', budgetMonth: '2026-03', amount: -5500, label: 'CAFÉ DE FLORE', rawLabel: 'CARTE CAFE DE FLORE' }),
      tx('loyer', { date: '2026-02-05', bookedOn: '2026-02-05', budgetMonth: '2026-02', amount: -80000, label: 'MARTIN IMMOBILIER', rawLabel: 'PRLV MARTIN' }),
    ]))
    await owner.mutation(api.annotations.assign, { txId: 'cafe', categoryId: 'outings' })
    await owner.mutation(api.annotations.name, { txId: 'cafe', label: 'Brasserie Saint-Germain', description: 'déjeuner équipe' })

    expect((await owner.query(api.ledger.search, { query: 'brasserie' })).transactions.map((t) => t.id)).toEqual(['cafe'])
    expect((await owner.query(api.ledger.search, { query: 'dejeuner' })).transactions.map((t) => t.id)).toEqual(['cafe'])
    expect((await owner.query(api.ledger.search, { query: '>100' })).transactions.map((t) => t.id)).toEqual(['loyer'])
    expect((await owner.query(api.ledger.search, { query: '40-60' })).transactions.map((t) => t.id)).toEqual(['cafe'])
    expect((await owner.query(api.ledger.search, { query: 'cat:sorties' })).transactions.map((t) => t.id)).toEqual(['cafe'])
    expect((await owner.query(api.ledger.search, { query: 'mars 2026' })).transactions.map((t) => t.id)).toEqual(['cafe'])
    const quick = await owner.query(api.ledger.quickSearch, { query: 'flore' })
    expect(quick.total).toBe(1)
    expect(quick.items[0].customLabel).toBe('Brasserie Saint-Germain')
  })

  it('savingsTransactions, byId, byRefs, unclassified et accountStats répondent de manière ciblée', async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.addAccount, { id: 'bourso', bank: 'boursobank', type: 'current', name: 'Bourso' })
    await owner.mutation(api.settings.addAccount, { id: 'livret', bank: 'boursobank', type: 'savings', name: 'Livret A' })
    await owner.mutation(api.ledger.importFile, file([
      tx('cur-1', { account: 'bourso', date: '2026-03-01', bookedOn: '2026-03-01', budgetMonth: '2026-03', amount: -2000 }),
      tx('sav-1', { account: 'livret', date: '2026-03-15', bookedOn: '2026-03-15', budgetMonth: '2026-03', amount: 50000, kind: 'transfer' }),
    ]))

    const savings = await owner.query(api.ledger.savingsTransactions, {})
    expect(savings.map((t) => t.id)).toEqual(['sav-1'])

    const detail = await owner.query(api.ledger.byId, { txId: 'cur-1' })
    expect(detail?.transaction.id).toBe('cur-1')

    const byRefs = await owner.query(api.ledger.byRefs, { refs: [txRef('cur-1')] })
    expect(byRefs.transactions.map((t) => t.id)).toEqual(['cur-1'])

    const unc = await owner.query(api.ledger.unclassified, {})
    expect(unc.transactions.map((t) => t.id)).toContain('cur-1')

    const meta = await owner.query(api.ledger.meta, {})
    expect(meta.accountStats).toEqual(
      expect.arrayContaining([
        { account: 'bourso', minDate: '2026-03-01', maxDate: '2026-03-01' },
        { account: 'livret', minDate: '2026-03-15', maxDate: '2026-03-15' },
      ]),
    )
  })

  it('refreshDerived recalcule searchText (avec le nom canonique) et monthSummaries de façon idempotente', async () => {
    const { t, owner } = await setup()
    await owner.mutation(
      api.ledger.importFile,
      file([
        tx('amzn', { label: 'AMZN Mktp FR', rawLabel: 'CARTE 10/09/26 AMZN Mktp FR', amount: -2500 }),
        tx('crf', { label: 'CARREFOUR MARKET PARIS', rawLabel: 'CARTE 10/09/26 CARREFOUR MARKET PARIS', amount: -4000 }),
      ]),
    )
    // Recherche par nom canonique dès l'import.
    expect((await owner.query(api.ledger.search, { query: 'amazon' })).transactions.map((x) => x.id)).toEqual(['amzn'])

    // Simule un ancien searchText sans nom canonique (avant enrichissement du catalogue).
    await t.run(async (ctx) => {
      const docs = await ctx.db.query('transactions').collect()
      for (const doc of docs) {
        if (doc.txId === 'amzn') await ctx.db.patch(doc._id, { searchText: 'amzn mktp fr' })
      }
    })
    expect((await owner.query(api.ledger.search, { query: 'amazon' })).transactions).toEqual([])

    const first = await t.mutation(internal.flows.refreshDerived, {})
    expect(first).toEqual({ users: 2, patched: 1 })
    expect((await owner.query(api.ledger.search, { query: 'amazon' })).transactions.map((x) => x.id)).toEqual(['amzn'])

    // Second appel : idempotent, zéro document retouché.
    const second = await t.mutation(internal.flows.refreshDerived, {})
    expect(second).toEqual({ users: 2, patched: 0 })

    // Le résumé mensuel reflète le classement par le catalogue (Carrefour classé, Amazon à classer).
    const meta = await owner.query(api.ledger.meta, {})
    const sept = meta.monthSummaries.find((m) => m.month === '2026-09')
    expect(sept?.unclassifiedCount).toBe(1)
    expect(sept?.categorySpent.daily).toBe(4000)
  })
})

describe('previewRule', () => {
  it('filtre par contains, merchant, amount, account et mcc avec tri date desc et nommage', async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.addAccount, { id: 'bourso', bank: 'boursobank', type: 'current', name: 'Bourso' })
    await owner.mutation(api.settings.addAccount, { id: 'tr', bank: 'traderepublic', type: 'current', name: 'TR' })
    await owner.mutation(
      api.ledger.importFile,
      file([
        tx('c1', { date: '2026-09-01', bookedOn: '2026-09-01', label: 'CARREFOUR MARKET PARIS', rawLabel: 'CARTE CARREFOUR MARKET PARIS', amount: -4200, account: 'bourso', mcc: '5411' }),
        tx('c2', { date: '2026-09-05', bookedOn: '2026-09-05', label: 'CARREFOUR CITY LYON', rawLabel: 'CARTE CARREFOUR CITY LYON', amount: -1800, account: 'bourso', mcc: '5411' }),
        tx('c3', { date: '2026-09-08', bookedOn: '2026-09-08', label: 'CARREFOUR MARKET PARIS', rawLabel: 'CARTE CARREFOUR MARKET PARIS', amount: -4200, account: 'tr', mcc: '5411' }),
        tx('c4', { date: '2026-09-12', bookedOn: '2026-09-12', label: 'CARREFOUR EXPRESS', rawLabel: 'CARTE CARREFOUR EXPRESS', amount: -900, account: 'bourso' }),
        tx('c5', { date: '2026-09-15', bookedOn: '2026-09-15', label: 'CARREFOUR DRIVE', rawLabel: 'CARTE CARREFOUR DRIVE', amount: -6500, account: 'bourso' }),
        tx('c6', { date: '2026-09-20', bookedOn: '2026-09-20', label: 'CARREFOUR BIO', rawLabel: 'CARTE CARREFOUR BIO', amount: -3100, account: 'bourso' }),
        tx('short', { date: '2026-09-18', bookedOn: '2026-09-18', label: 'BP STATION', rawLabel: 'CARTE BP STATION', amount: -5000, account: 'bourso', mcc: '5541' }),
      ]),
    )
    await owner.mutation(api.annotations.name, { txId: 'c6', label: 'Courses Bio', description: 'fruits et légumes' })

    // contains (≥ 3 car.) : 6 opérations, 5 dans sample par défaut, triées par date desc, avec nommage.
    const byContains = await owner.query(api.ledger.previewRule, { contains: 'carrefour' })
    expect(byContains.total).toBe(6)
    expect(byContains.sample.map((x) => x.id)).toEqual(['c6', 'c5', 'c4', 'c3', 'c2'])
    expect(byContains.sample[0].customLabel).toBe('Courses Bio')
    expect(byContains.sample[0].description).toBe('fruits et légumes')

    // limit personnalisé.
    const limited = await owner.query(api.ledger.previewRule, { contains: 'carrefour', limit: 2 })
    expect(limited.total).toBe(6)
    expect(limited.sample.map((x) => x.id)).toEqual(['c6', 'c5'])

    // contains (< 3 car.) : passe par l'index par date.
    const shortContains = await owner.query(api.ledger.previewRule, { contains: 'BP' })
    expect(shortContains.total).toBe(1)
    expect(shortContains.sample.map((x) => x.id)).toEqual(['short'])

    // merchant (libellé exact, insensible à la casse et aux espaces multiples).
    const byMerchant = await owner.query(api.ledger.previewRule, { merchant: '  carrefour   market paris ' })
    expect(byMerchant.total).toBe(2)
    expect(byMerchant.sample.map((x) => x.id)).toEqual(['c3', 'c1'])

    // contains + amount.
    const byAmount = await owner.query(api.ledger.previewRule, { contains: 'carrefour', amount: -4200 })
    expect(byAmount.total).toBe(2)
    expect(byAmount.sample.map((x) => x.id)).toEqual(['c3', 'c1'])

    // account seul et combiné avec contains.
    const byAccountOnly = await owner.query(api.ledger.previewRule, { account: 'tr' })
    expect(byAccountOnly.total).toBe(1)
    expect(byAccountOnly.sample.map((x) => x.id)).toEqual(['c3'])

    const byContainsAccount = await owner.query(api.ledger.previewRule, { contains: 'carrefour', account: 'tr' })
    expect(byContainsAccount.total).toBe(1)
    expect(byContainsAccount.sample.map((x) => x.id)).toEqual(['c3'])

    // mcc.
    const byMcc = await owner.query(api.ledger.previewRule, { mcc: ['5541'] })
    expect(byMcc.total).toBe(1)
    expect(byMcc.sample.map((x) => x.id)).toEqual(['short'])
  })

  it('renvoie vide pour une règle invalide', async () => {
    const { owner } = await setup()
    await owner.mutation(api.ledger.importFile, file([tx('a', { label: 'CARREFOUR', amount: -1000 })]))

    expect(await owner.query(api.ledger.previewRule, {})).toEqual({ total: 0, sample: [] })
    expect(await owner.query(api.ledger.previewRule, { amount: -1000 })).toEqual({ total: 0, sample: [] })
    expect(await owner.query(api.ledger.previewRule, { contains: '   ' })).toEqual({ total: 0, sample: [] })
    expect(await owner.query(api.ledger.previewRule, { merchant: '   ' })).toEqual({ total: 0, sample: [] })
  })

  it('exclut les opérations superseded et isole chaque utilisateur', async () => {
    const { t, owner, other } = await setup()
    await owner.mutation(
      api.ledger.importFile,
      file([
        tx('active', { date: '2026-09-10', label: 'CARREFOUR ACTIF', rawLabel: 'CARTE CARREFOUR ACTIF' }),
        tx('old', { date: '2026-09-11', label: 'CARREFOUR SUP', rawLabel: 'CARTE CARREFOUR SUP' }),
      ]),
    )
    // Marque 'old' comme superseded en base.
    await t.run(async (ctx) => {
      const docs = await ctx.db.query('transactions').collect()
      for (const doc of docs) {
        if (doc.txId === 'old') await ctx.db.patch(doc._id, { superseded: true })
      }
    })

    const res = await owner.query(api.ledger.previewRule, { contains: 'carrefour' })
    expect(res.total).toBe(1)
    expect(res.sample.map((x) => x.id)).toEqual(['active'])

    const byAccount = await owner.query(api.ledger.previewRule, { account: 'bourso' })
    expect(byAccount.total).toBe(1)
    expect(byAccount.sample.map((x) => x.id)).toEqual(['active'])

    await expect(t.query(api.ledger.previewRule, { contains: 'carrefour' })).rejects.toThrow('Accès refusé')
    await expect(other.query(api.ledger.previewRule, { contains: 'carrefour' })).rejects.toThrow('Accès refusé')
  })
})

describe('cohérence', () => {
  it('enregistre balanceSnapshots à l’import et vérifie la cohérence compte par compte et le pont', async () => {
    const { t, owner } = await setup()
    await owner.mutation(api.settings.addAccount, {
      id: 'bourso',
      bank: 'boursobank',
      type: 'current',
      name: 'Perso',
    })
    await owner.mutation(api.ledger.importFile, {
      ...file([
        tx('t1', { bookedOn: '2026-09-05', date: '2026-09-05', amount: -4000 }),
        tx('t2', { bookedOn: '2026-09-12', date: '2026-09-12', amount: -6000 }),
      ]),
      closingBalances: [{ account: 'bourso', amount: 90000, asOf: '2026-09-30' }],
      balanceSnapshots: [
        { account: 'bourso', amount: 100000, asOf: '2026-08-31' },
        { account: 'bourso', amount: 90000, asOf: '2026-09-30' },
      ],
    })

    const report = await owner.query(api.ledger.coherence, { today: '2026-10-01' })
    expect(report.hasIssues).toBe(false)
    expect(report.accounts[0]).toMatchObject({
      account: 'bourso',
      status: 'ok',
      from: '2026-08-31',
      to: '2026-09-30',
      totalDiscrepancy: 0,
    })
    expect(report.bridge).toMatchObject({
      from: '2026-08-31',
      to: '2026-09-30',
      cashDelta: -10000,
      residual: 0,
      realSavings: -10000,
    })

    // Un snapshot de fin incohérent déclenche un écart réel.
    await owner.mutation(api.ledger.importFile, {
      ...file([tx('t1', { bookedOn: '2026-09-05', date: '2026-09-05', amount: -4000 })]),
      closingBalances: [{ account: 'bourso', amount: 85000, asOf: '2026-09-30' }],
      balanceSnapshots: [{ account: 'bourso', amount: 85000, asOf: '2026-09-30' }],
    })
    const mismatch = await owner.query(api.ledger.coherence, { today: '2026-10-01' })
    expect(mismatch.hasIssues).toBe(true)
    expect(mismatch.accounts[0]).toMatchObject({ status: 'mismatch', totalDiscrepancy: -5000 })

    // La purge du compte supprime aussi ses balanceSnapshots.
    await owner.mutation(api.settings.removeAccount, { id: 'bourso' })
    const userId = await t.run(async (ctx) => (await ctx.db.query('users').first())!._id)
    await t.mutation(internal.ledger.purgeAccount, { userId, account: 'bourso', bank: 'boursobank' })
    const remaining = await t.run(async (ctx) => ctx.db.query('balanceSnapshots').collect())
    expect(remaining).toEqual([])
  })

  it('signale un virement interne orphelin avec son libellé choisi et refuse un accès étranger', async () => {
    const { owner, other } = await setup()
    await owner.mutation(api.settings.addAccount, { id: 'bourso', bank: 'boursobank', type: 'current', name: 'Perso' })
    await owner.mutation(api.settings.setOwnerNames, { ownerNames: ['Camille Dupont'] })
    await owner.mutation(
      api.ledger.importFile,
      file([
        tx('o1', {
          kind: 'transfer',
          amount: -20000,
          label: 'DUPONT Camille',
          rawLabel: 'VIR SEPA DUPONT Camille',
          bookedOn: '2026-09-10',
          date: '2026-09-10',
        }),
      ]),
    )
    await owner.mutation(api.annotations.name, { txId: 'o1', label: 'Virement vers Livret' })

    const report = await owner.query(api.ledger.coherence, { today: '2026-09-15' })
    expect(report.hasIssues).toBe(true)
    expect(report.orphans).toEqual([
      {
        txId: 'o1',
        account: 'bourso',
        date: '2026-09-10',
        amount: -20000,
        label: 'Virement vers Livret',
        staleOtherAccount: false,
      },
    ])

    await expect(other.query(api.ledger.coherence, {})).rejects.toThrow('Accès refusé')
  })
})

describe('accès', () => {
  it('refuse un visiteur anonyme et tout compte autre que le propriétaire', async () => {
    const { t, owner, other } = await setup()
    await owner.mutation(api.ledger.importFile, file([tx('a')]))
    await expect(t.query(api.ledger.exportAll, {})).rejects.toThrow('Accès refusé')
    await expect(other.query(api.ledger.exportAll, {})).rejects.toThrow('Accès refusé')
    await expect(other.query(api.ledger.monthView, { month: '2026-09' })).rejects.toThrow('Accès refusé')
    await expect(other.mutation(api.annotations.clearChoices, { field: 'category', id: 'x' })).rejects.toThrow('Accès refusé')
    await expect(other.mutation(api.annotations.assign, { txId: 'a', categoryId: 'x' })).rejects.toThrow('Accès refusé')
    expect((await owner.query(api.ledger.exportAll, {})).transactions).toHaveLength(1)
  })
})
