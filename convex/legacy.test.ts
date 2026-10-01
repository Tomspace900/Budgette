/// <reference types="vite/client" />
// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/domain/settings'
import { api } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const { assignments: _a, plannedLinks: _p, planned: _planned, ...base } = DEFAULT_SETTINGS

/** Réglages tels que l'ancien format les enregistrait. */
const legacy = {
  ...base,
  lines: [{ id: 'rent', name: 'Loyer', categoryId: 'housing' }],
  rules: [{ id: 'u1', lineId: 'rent', contains: 'MARTIN' }],
  targetHistory: [
    { from: '2026-01', targets: { salary: 0, envelope: 0, envelopeGroceries: 0, dca: 0, livretProvision: 0, lines: { rent: 80000 } } },
  ],
}

async function setup() {
  const t = convexTest(schema, modules)
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { email: 'moi@example.com' })
    await ctx.db.insert('settings', { userId: id, ...legacy })
    await ctx.db.insert('annotations', { userId: id, txId: 'a', assignment: 'rent' })
    await ctx.db.insert('annotations', { userId: id, txId: 'b', assignment: 'outings', exceptional: true })
    return id
  })
  return { t, owner: t.withIdentity({ subject: `${userId}|session` }) }
}

const expected = [
  { txId: 'a', assignment: 'housing', planned: 'rent' },
  { txId: 'b', assignment: 'outings', exceptional: true },
]

describe('base au format précédent', () => {
  it('se lit au format courant avant toute conversion', async () => {
    const { owner } = await setup()
    const settings = await owner.query(api.settings.get, {})
    expect(settings?.planned).toEqual([{ id: 'rent', name: 'Loyer' }])
    expect(settings?.rules).toEqual([{ id: 'u1', categoryId: 'housing', plannedId: 'rent', contains: 'MARTIN' }])
    expect(await owner.query(api.annotations.list, {})).toEqual(expected)
  })

  it('se convertit en base, une seule fois', async () => {
    const { t, owner } = await setup()
    await owner.mutation(api.settings.migrate, {})
    await owner.mutation(api.settings.migrate, {})
    const stored = await t.run(async (ctx) => ({
      settings: await ctx.db.query('settings').first(),
      annotations: await ctx.db.query('annotations').collect(),
    }))
    expect(stored.settings).not.toHaveProperty('lines')
    expect(stored.settings?.targetHistory[0].targets).toEqual(expect.objectContaining({ planned: { rent: 80000 } }))
    expect(stored.annotations.map(({ txId, assignment, planned }) => ({ txId, assignment, planned }))).toEqual([
      { txId: 'a', assignment: 'housing', planned: 'rent' },
      { txId: 'b', assignment: 'outings', planned: undefined },
    ])
    expect(await owner.query(api.annotations.list, {})).toEqual(expected)
  })

  it('un enregistrement des réglages convertit d’abord les annotations', async () => {
    const { owner } = await setup()
    const settings = (await owner.query(api.settings.get, {}))!
    await owner.mutation(api.settings.save, { settings: { ...settings, planned: [] } })
    expect(await owner.query(api.annotations.list, {})).toEqual(expected)
  })
})
