/// <reference types="vite/client" />
// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/domain/settings'
import { api } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const { assignments: _assignments, plannedLinks: _plannedLinks, smoothing: _smoothing, ...defaults } = DEFAULT_SETTINGS

async function setup() {
  const t = convexTest(schema, modules)
  const [ownerId, otherId] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'moi@example.com' }),
    await ctx.db.insert('users', { email: 'autre@example.com' }),
  ])
  return {
    owner: t.withIdentity({ subject: `${ownerId}|session` }),
    other: t.withIdentity({ subject: `${otherId}|session` }),
  }
}

describe('réglages', () => {
  it('sont absents sur une base vierge', async () => {
    const { owner } = await setup()
    expect(await owner.query(api.settings.get, {})).toBeNull()
  })

  it('les réglages par défaut passent la validation et se relisent à l\'identique', async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.save, { settings: defaults })
    expect(await owner.query(api.settings.get, {})).toEqual(defaults)
  })

  it('un second enregistrement remplace le premier', async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.save, { settings: defaults })
    const edited = {
      ...defaults,
      categories: [...defaults.categories, { id: 'pets', name: 'Animaux' }],
      rules: [{ id: 'u1', categoryId: 'pets', contains: 'veto' }, ...defaults.rules],
      projection: { annualRate: 0.07, years: 20, peaValue: 250000 },
    }
    await owner.mutation(api.settings.save, { settings: edited })
    expect(await owner.query(api.settings.get, {})).toEqual(edited)
  })

  it('refuse un autre compte', async () => {
    const { other } = await setup()
    await expect(other.query(api.settings.get, {})).rejects.toThrow('Accès refusé')
    await expect(other.mutation(api.settings.save, { settings: defaults })).rejects.toThrow('Accès refusé')
  })
})
