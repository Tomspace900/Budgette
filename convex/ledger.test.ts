/// <reference types="vite/client" />
// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/domain/settings'
import type { Transaction } from '../src/domain/types'
import { api } from './_generated/api'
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
    const all = await owner.query(api.ledger.transactions, {})
    expect(all.map((t) => t.id).sort()).toEqual(['a', 'b', 'c'])
    const meta = await owner.query(api.ledger.meta, {})
    expect(meta.imports).toHaveLength(2)
    expect(meta.balances).toEqual([{ account: 'bourso', amount: -1779, asOf: '2026-09-30' }])
  })

  it('le dernier export fait foi pour une opération déjà connue', async () => {
    const { owner } = await setup()
    await owner.mutation(api.ledger.importFile, file([tx('a', { label: 'Ancien' })]))
    await owner.mutation(api.ledger.importFile, file([tx('a', { label: 'Nouveau' })]))
    expect((await owner.query(api.ledger.transactions, {}))[0].label).toBe('Nouveau')
  })

  it('requalifie les flux entre comptes à chaque import', async () => {
    const { owner } = await setup()
    const out = tx('b:1', { kind: 'transfer', amount: -30000, label: 'DUPONT Camille', rawLabel: 'VIR SEPA DUPONT Camille', accountNumber: '00012345678', bookedOn: '2026-09-02', date: '2026-09-02' })
    await owner.mutation(api.ledger.importFile, file([out]))
    expect((await owner.query(api.ledger.transactions, {}))[0].flow).toBe('external')

    const inbound = tx('tr:1', { account: 'tr', kind: 'transfer', amount: 30000, bankType: 'TRANSFER_INBOUND', counterpartyName: 'M DUPONT CAMILLE', counterpartyIban: 'FR7612345000010001234567801', bookedOn: '2026-09-02', date: '2026-09-02' })
    await owner.mutation(api.ledger.importFile, { ...file([inbound], 'tr.csv'), bank: 'traderepublic', accounts: ['tr'], closingBalances: [] })
    const byId = new Map((await owner.query(api.ledger.transactions, {})).map((t) => [t.id, t]))
    expect(byId.get('b:1')).toMatchObject({ flow: 'internal', pairedWith: 'tr:1' })
    expect(byId.get('tr:1')).toMatchObject({ flow: 'internal', pairedWith: 'b:1' })
  })

  it('une opération enregistrée avec un flux périmé est requalifiée à la lecture', async () => {
    const { t, owner } = await setup()
    // Comme une opération rapprochée par une règle qui n'existe plus : rien à réimporter.
    await owner.mutation(api.ledger.importFile, file([tx('a')]))
    await t.run(async (ctx) => {
      const doc = (await ctx.db.query('transactions').collect())[0]
      await ctx.db.patch(doc._id, { flow: 'internal', pairedWith: 'disparu' })
    })
    const [a] = await owner.query(api.ledger.transactions, {})
    expect(a.flow).toBe('external')
    expect(a.pairedWith).toBeUndefined()
  })

  it('mes noms enregistrés requalifient les virements déjà importés', async () => {
    const { owner } = await setup()
    const out = tx('b:2', { kind: 'transfer', amount: -15000, label: 'DUPONT Camille', bookedOn: '2026-09-10', date: '2026-09-10' })
    const inbound = tx('ce:2', { account: 'ce', kind: 'transfer', amount: 15000, label: 'M DUPONT CAMILLE', bookedOn: '2026-09-11', date: '2026-09-11' })
    await owner.mutation(api.ledger.importFile, file([out, inbound]))
    expect((await owner.query(api.ledger.transactions, {})).map((t) => t.flow)).toEqual(['external', 'external'])

    const { assignments: _a, plannedLinks: _p, smoothing: _s, ...defaults } = DEFAULT_SETTINGS
    await owner.mutation(api.settings.save, { settings: { ...defaults, ownerNames: ['Camille Dupont'] } })
    const byId = new Map((await owner.query(api.ledger.transactions, {})).map((t) => [t.id, t]))
    expect(byId.get('b:2')).toMatchObject({ flow: 'internal', pairedWith: 'ce:2' })
    expect(byId.get('ce:2')).toMatchObject({ flow: 'internal', pairedWith: 'b:2' })

    await owner.mutation(api.settings.save, { settings: defaults })
    expect((await owner.query(api.ledger.transactions, {})).map((t) => t.flow)).toEqual(['external', 'external'])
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
    expect((await owner.query(api.ledger.transactions, {})).map((t) => t.id).sort()).toEqual(['a', 'b'])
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

describe('accès', () => {
  it('refuse un visiteur anonyme et tout compte autre que le propriétaire', async () => {
    const { t, owner, other } = await setup()
    await owner.mutation(api.ledger.importFile, file([tx('a')]))
    await expect(t.query(api.ledger.transactions, {})).rejects.toThrow('Accès refusé')
    await expect(other.query(api.ledger.transactions, {})).rejects.toThrow('Accès refusé')
    await expect(other.mutation(api.annotations.clearChoices, { field: 'category', id: 'x' })).rejects.toThrow('Accès refusé')
    await expect(other.mutation(api.annotations.assign, { txId: 'a', categoryId: 'x' })).rejects.toThrow('Accès refusé')
    expect(await owner.query(api.ledger.transactions, {})).toHaveLength(1)
  })
})
