/// <reference types="vite/client" />
// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, EMPTY_TARGETS } from '../src/domain/settings'
import { api } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
const defaults = {
  livretFloor: DEFAULT_SETTINGS.livretFloor,
  ownerNames: DEFAULT_SETTINGS.ownerNames ?? [],
  accounts: DEFAULT_SETTINGS.accounts ?? [],
  accountRules: DEFAULT_SETTINGS.accountRules ?? [],
  categories: DEFAULT_SETTINGS.categories.map((c) => ({ ...c, nature: c.nature ?? ('expense' as const) })),
  envelopes: DEFAULT_SETTINGS.envelopes ?? [],
  incomes: DEFAULT_SETTINGS.incomes ?? [],
  savingsGoals: DEFAULT_SETTINGS.savingsGoals ?? [],
  planned: DEFAULT_SETTINGS.planned,
  referenceIncome: DEFAULT_SETTINGS.referenceIncome,
  rules: DEFAULT_SETTINGS.rules,
  targetHistory: DEFAULT_SETTINGS.targetHistory,
  projection: DEFAULT_SETTINGS.projection,
}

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

describe('réglages normalisés', () => {
  it('sont absents sur une base vierge', async () => {
    const { owner } = await setup()
    expect(await owner.query(api.settings.get, {})).toBeNull()
  })

  it("restore enregistre les réglages par défaut et les relit à l'identique", async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.restore, { settings: defaults })
    expect(await owner.query(api.settings.get, {})).toEqual(defaults)
  })

  it('un second restore remplace le premier', async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.restore, { settings: defaults })
    const edited = {
      ...defaults,
      categories: [...defaults.categories, { id: 'pets', name: 'Animaux', nature: 'expense' as const }],
      rules: [{ id: 'u1', categoryId: 'pets', contains: 'veto' }, ...defaults.rules],
      projection: { annualRate: 0.07, years: 20, peaValue: 250000, peaOpening: 10000 },
    }
    await owner.mutation(api.settings.restore, { settings: edited })
    expect(await owner.query(api.settings.get, {})).toEqual(edited)
  })

  it('une première mutation atomique initialise la base par défaut puis applique le changement', async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.setLivretFloor, { amount: 300_000 })
    const saved = await owner.query(api.settings.get, {})
    expect(saved).toEqual({ ...defaults, livretFloor: 300_000 })
  })

  it('modifie comptes, règles automatiques de compte et suppression avec règles liées', async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.addAccount, {
      id: 'livretA',
      bank: 'boursobank',
      type: 'savings',
      name: 'Livret A',
      number: '00087654321',
    })
    await owner.mutation(api.settings.ensureAccountRules, {})
    let saved = (await owner.query(api.settings.get, {}))!
    expect(saved.accounts).toEqual([
      { id: 'livretA', bank: 'boursobank', type: 'savings', name: 'Livret A', number: '00087654321' },
    ])
    expect(saved.accountRules).toEqual(['livretA'])
    expect(saved.rules[0]).toEqual({
      id: 'account-livretA',
      account: 'livretA',
      categoryId: 'savings',
      plannedId: 'livret',
    })

    // Modifier le compte ne perd pas autoRuleCreated et peut effacer un champ optionnel (null).
    await owner.mutation(api.settings.updateAccount, { id: 'livretA', patch: { name: 'Livret Bleu', number: null } })
    saved = (await owner.query(api.settings.get, {}))!
    expect(saved.accounts[0]).toEqual({ id: 'livretA', bank: 'boursobank', type: 'savings', name: 'Livret Bleu' })
    expect(saved.accountRules).toEqual(['livretA'])

    // Supprimer le compte retire aussi sa règle « compte ».
    await owner.mutation(api.settings.removeAccount, { id: 'livretA' })
    saved = (await owner.query(api.settings.get, {}))!
    expect(saved.accounts).toEqual([])
    expect(saved.rules).toEqual([])
  })

  it('ajoute, modifie et supprime une catégorie en nettoyant règles, budgets et annotations', async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.addCategory, { id: 'pets', name: 'Animaux' })
    await owner.mutation(api.settings.updateCategory, {
      id: 'pets',
      patch: { name: 'Compagnons', icon: 'dog', color: 'amber' },
    })
    await owner.mutation(api.settings.addBudgetLine, { id: 'vet', kind: 'planned', name: 'Vétérinaire' })
    await owner.mutation(api.settings.addRule, { id: 'r1', categoryId: 'pets', contains: 'CROQUETTES' })
    await owner.mutation(api.settings.addRule, { id: 'r2', categoryId: 'pets', plannedId: 'vet', contains: 'VETO' })
    await owner.mutation(api.annotations.assign, { txId: 'tx1', categoryId: 'pets' })

    // Insérée juste avant « Divers ».
    let saved = (await owner.query(api.settings.get, {}))!
    const petsIdx = saved.categories.findIndex((c) => c.id === 'pets')
    const miscIdx = saved.categories.findIndex((c) => c.id === 'misc')
    expect(petsIdx).toBe(miscIdx - 1)
    expect(saved.categories[petsIdx]).toEqual({
      id: 'pets',
      name: 'Compagnons',
      nature: 'expense',
      icon: 'dog',
      color: 'amber',
    })

    // Suppression : r1 disparaît, r2 bascule en Divers, l'annotation tx1 est effacée.
    await owner.mutation(api.settings.removeCategory, { id: 'pets' })
    saved = (await owner.query(api.settings.get, {}))!
    expect(saved.categories.some((c) => c.id === 'pets')).toBe(false)
    expect(saved.rules).toEqual([{ id: 'r2', categoryId: 'misc', plannedId: 'vet', contains: 'VETO' }])
    expect(await owner.query(api.annotations.list, {})).toEqual([])
  })

  it('gère les lignes budgétaires, la périodicité annuelle et le nettoyage des lignes orphelines', async () => {
    const { owner } = await setup()
    await owner.mutation(api.settings.addBudgetLine, { id: 'gym', kind: 'planned', name: 'Sport' })
    await owner.mutation(api.settings.addRule, { id: 'r-gym', categoryId: 'leisure', plannedId: 'gym', contains: 'FIT' })
    await owner.mutation(api.annotations.linkPlanned, { txId: 'tx-gym', plannedId: 'gym' })
    await owner.mutation(api.settings.setTargets, {
      from: '2026-01',
      targets: { ...EMPTY_TARGETS, incomes: { salary: 250_000 }, envelopes: { essential: 20_000, pleasure: 10_000 }, planned: { gym: 3000 }, defaultEnvelope: 'pleasure' },
    })
    await owner.mutation(api.settings.setPlannedPeriod, { id: 'gym', period: 'yearly' })
    let saved = (await owner.query(api.settings.get, {}))!
    expect(saved.planned).toEqual([{ id: 'gym', name: 'Sport', period: 'yearly' }])
    expect(saved.targetHistory.find((h) => h.from === '2026-01')?.targets.planned.gym).toBe(36_000)

    await owner.mutation(api.settings.addBudget, { from: '2026-06' })
    await owner.mutation(api.settings.removeLine, { kind: 'planned', id: 'gym', from: '2026-06' })
    saved = (await owner.query(api.settings.get, {}))!
    expect(saved.planned).toHaveLength(1)

    // Retirée du dernier budget : ligne supprimée, règle détachée, annotation effacée.
    await owner.mutation(api.settings.removeLine, { kind: 'planned', id: 'gym', from: '2026-01' })
    saved = (await owner.query(api.settings.get, {}))!
    expect(saved.planned).toEqual([])
    expect(saved.rules).toEqual([{ id: 'r-gym', categoryId: 'leisure', contains: 'FIT' }])
    expect(await owner.query(api.annotations.list, {})).toEqual([])
  })

  it('refuse un autre compte sur les lectures et écritures', async () => {
    const { other } = await setup()
    await expect(other.query(api.settings.get, {})).rejects.toThrow('Accès refusé')
    await expect(other.mutation(api.settings.restore, { settings: defaults })).rejects.toThrow('Accès refusé')
    await expect(other.mutation(api.settings.setLivretFloor, { amount: 100 })).rejects.toThrow('Accès refusé')
  })
})
