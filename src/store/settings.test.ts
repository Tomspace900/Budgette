import { beforeEach, describe, expect, it, vi } from 'vitest'

// Le serveur est remplacé par un espion : on vérifie les mutations atomiques envoyées.
const mutation = vi.hoisted(() => vi.fn())
vi.mock('@/lib/convex', () => ({ mutate: mutation, reportSyncError: vi.fn() }))

import { getFunctionName } from 'convex/server'
import { DEFAULT_SETTINGS, envelopeOf, lastTarget, targetsFor } from '@/domain/settings'
import { api } from '../../convex/_generated/api'
import { ensureAccountRules, receiveRemoteSettings, restoreSettings, snapshotSettings, useSettings } from './settings'

const { assignments: _assignments, plannedLinks: _plannedLinks, smoothing: _smoothing, ...defaults } = DEFAULT_SETTINGS
const calledWith = () => mutation.mock.calls.map(([fn, args]) => [getFunctionName(fn), args] as const)

beforeEach(async () => {
  vi.useFakeTimers()
  mutation.mockReset().mockResolvedValue(null)
  receiveRemoteSettings(null)
  await vi.runAllTimersAsync()
  mutation.mockClear()
})

describe('synchronisation des réglages', () => {
  it('ce qui vient du serveur est appliqué sans être renvoyé', async () => {
    receiveRemoteSettings({ ...defaults, livretFloor: 400_000 })
    await vi.runAllTimersAsync()
    expect(useSettings.getState().livretFloor).toBe(400_000)
    expect(mutation).not.toHaveBeenCalled()
  })

  it('une base vierge donne les réglages par défaut', () => {
    receiveRemoteSettings({ ...defaults, livretFloor: 400_000 })
    receiveRemoteSettings(null)
    expect(useSettings.getState().livretFloor).toBe(DEFAULT_SETTINGS.livretFloor)
  })

  it('les curseurs de projection rapprochés partent en un seul appel atomique', async () => {
    const { setProjection } = useSettings.getState()
    setProjection({ annualRate: 0.06 })
    setProjection({ annualRate: 0.07 })
    setProjection({ years: 20 })
    expect(mutation).not.toHaveBeenCalled()
    await vi.runAllTimersAsync()
    expect(mutation).toHaveBeenCalledTimes(1)
    expect(mutation).toHaveBeenCalledWith(api.settings.setProjection, {
      patch: { annualRate: 0.07, years: 20 },
    })
  })

  it("une mise à jour du serveur n'écrase pas un curseur de projection en attente d'envoi", async () => {
    useSettings.getState().setProjection({ years: 20 })
    receiveRemoteSettings({ ...defaults, projection: { ...defaults.projection, years: 5 } })
    expect(useSettings.getState().projection.years).toBe(20)
    await vi.runAllTimersAsync()
    expect(mutation).toHaveBeenCalledWith(api.settings.setProjection, { patch: { years: 20 } })
  })

  it('un classement manuel envoie uniquement annotations.assign', async () => {
    useSettings.getState().assign('tx1', 'shopping')
    await vi.runAllTimersAsync()
    expect(mutation).toHaveBeenCalledTimes(1)
    expect(mutation).toHaveBeenCalledWith(api.annotations.assign, { txId: 'tx1', categoryId: 'shopping', fromAi: undefined })
  })

  it('une règle sans dépense prévue part sans champ vide', () => {
    useSettings.getState().addRule({ contains: 'EDF', categoryId: 'housing', plannedId: undefined })
    expect(mutation).toHaveBeenCalledTimes(1)
    const [[name, args]] = calledWith()
    expect(name).toBe(getFunctionName(api.settings.addRule))
    expect(args).toMatchObject({ contains: 'EDF', categoryId: 'housing' })
    expect('plannedId' in args).toBe(false)
  })
})

describe("annulation d'une suppression", () => {
  it('une catégorie supprimée revient avec ses règles et ses classements', async () => {
    const state = useSettings.getState()
    const id = state.addCategory('Vacances')
    const location = state.addPlanned('Location')
    state.addRule({ contains: 'CAMPING', categoryId: id })
    state.addRule({ contains: 'GITE', categoryId: id, plannedId: location })
    state.assign('tx1', id)
    const before = snapshotSettings()

    mutation.mockClear()
    useSettings.getState().removeCategory(id)
    expect(useSettings.getState().categories.some((c) => c.id === id)).toBe(false)
    expect(useSettings.getState().assignments).not.toHaveProperty('tx1')
    // La règle qui rattache à une dépense prévue reste, en « Divers » ; l'autre disparaît.
    expect(useSettings.getState().rules.filter((r) => r.contains === 'CAMPING' || r.contains === 'GITE')).toEqual([
      expect.objectContaining({ contains: 'GITE', categoryId: 'misc', plannedId: location }),
    ])
    expect(mutation).toHaveBeenCalledWith(api.settings.removeCategory, { id })

    mutation.mockClear()
    restoreSettings(before)
    const after = useSettings.getState()
    expect(after.categories).toEqual(before.categories)
    expect(after.rules).toEqual(before.rules)
    expect(after.planned).toEqual(before.planned)
    expect(after.assignments).toEqual(before.assignments)
    expect(mutation).toHaveBeenCalledWith(api.settings.restore, expect.objectContaining({ settings: expect.anything() }))
    expect(mutation).toHaveBeenCalledWith(api.annotations.assign, { txId: 'tx1', categoryId: id, fromAi: undefined })
  })
})

describe('périodicité des dépenses prévues', () => {
  it('passer en annuelle convertit les cibles sans changer la part mensuelle', () => {
    useSettings.setState({ planned: [{ id: 'insurance', name: 'Assurances' }] })
    const state = useSettings.getState()
    state.setTargets('2026-01', (t) => ({ ...t, planned: { ...t.planned, insurance: 3000 } }))
    state.setTargets('2026-06', (t) => ({ ...t, planned: { ...t.planned, insurance: 3500 } }))
    mutation.mockClear()
    useSettings.getState().setPlannedPeriod('insurance', 'yearly')
    const after = useSettings.getState()
    expect(after.planned.find((p) => p.id === 'insurance')?.period).toBe('yearly')
    expect(after.targetHistory.filter((h) => h.from >= '2026-01').map((h) => h.targets.planned.insurance)).toEqual([36000, 42000])
    expect(mutation).toHaveBeenCalledWith(api.settings.setPlannedPeriod, { id: 'insurance', period: 'yearly' })

    useSettings.getState().setPlannedPeriod('insurance', 'monthly')
    expect(useSettings.getState().targetHistory.filter((h) => h.from >= '2026-01').map((h) => h.targets.planned.insurance)).toEqual([3000, 3500])
  })
})

describe('catégories indispensables', () => {
  it('les autres se suppriment, celles-ci non', () => {
    receiveRemoteSettings(defaults)
    useSettings.getState().removeCategory('misc')
    useSettings.getState().removeCategory('salary')
    const ids = useSettings.getState().categories.map((c) => c.id)
    expect(ids).toContain('misc')
    expect(ids).not.toContain('salary')
    expect(mutation).toHaveBeenCalledTimes(1)
    expect(mutation).toHaveBeenCalledWith(api.settings.removeCategory, { id: 'salary' })
  })
})

describe('règles des comptes', () => {
  it('un livret déclaré reçoit sa règle, enregistrée', () => {
    receiveRemoteSettings({ ...defaults, accounts: [{ id: 'livretA', bank: 'boursobank', type: 'savings', name: 'Livret A' }] })
    ensureAccountRules()
    expect(useSettings.getState().rules[0]).toEqual({ id: 'account-livretA', account: 'livretA', categoryId: 'savings', plannedId: 'livret' })
    expect(mutation).toHaveBeenCalledWith(api.settings.ensureAccountRules, {})
    mutation.mockClear()
    ensureAccountRules()
    expect(useSettings.getState().rules.filter((r) => r.account === 'livretA')).toHaveLength(1)
    expect(mutation).not.toHaveBeenCalled()
  })
})

describe('lignes de chaque budget', () => {
  it('une ligne retirée d’un budget reste dans les autres ; retirée du dernier, elle est supprimée', () => {
    receiveRemoteSettings(defaults)
    const state = useSettings.getState()
    const gym = state.addPlanned('Sport')
    state.addRule({ contains: 'FITNESS', categoryId: 'leisure', plannedId: gym })
    state.setTargets('2026-01', (t) => ({ ...t, planned: { ...t.planned, [gym]: 3000 } }))
    useSettings.getState().addBudget('2026-06')

    mutation.mockClear()
    useSettings.getState().removeLine('planned', gym, '2026-06')
    let after = useSettings.getState()
    expect(after.planned.some((p) => p.id === gym)).toBe(true)
    // Reprise ailleurs, au montant du budget qui la porte encore.
    expect(lastTarget(after, 'planned', gym)).toBe(3000)
    expect(targetsFor(after, '2026-06').planned).not.toHaveProperty(gym)
    expect(targetsFor(after, '2026-01').planned[gym]).toBe(3000)
    expect(mutation).toHaveBeenCalledWith(api.settings.removeLine, { kind: 'planned', id: gym, from: '2026-06' })

    useSettings.getState().removeLine('planned', gym, '2026-01')
    after = useSettings.getState()
    expect(after.planned.some((p) => p.id === gym)).toBe(false)
    expect(after.rules.find((r) => r.contains === 'FITNESS')).not.toHaveProperty('plannedId')
    expect(mutation).toHaveBeenCalledWith(api.settings.removeLine, { kind: 'planned', id: gym, from: '2026-01' })
  })

  it('un budget supprimé emporte les lignes qu’il était seul à porter', () => {
    receiveRemoteSettings(defaults)
    useSettings.getState().setTargets('2026-01', (t) => ({ ...t, incomes: { ...t.incomes, salary: 250000 } }))
    useSettings.getState().addBudget('2026-06')
    const gym = useSettings.getState().addPlanned('Sport')
    useSettings.getState().setTargets('2026-06', (t) => ({ ...t, planned: { ...t.planned, [gym]: 3000 } }))

    mutation.mockClear()
    useSettings.getState().removeBudget('2026-06')
    const after = useSettings.getState()
    expect(after.planned.some((p) => p.id === gym)).toBe(false)
    expect(after.incomes?.map((i) => i.id)).toEqual(['salary'])
    expect(mutation).toHaveBeenCalledWith(api.settings.removeBudget, { from: '2026-06' })
  })
})

describe('enveloppes et revenus prévus', () => {
  it('une enveloppe retirée d’un budget y confie ses catégories à l’enveloppe par défaut ; retirée du dernier, elle est supprimée', () => {
    receiveRemoteSettings(defaults)
    const state = useSettings.getState()
    const car = state.addEnvelope('Voiture')
    state.setTargets('2026-01', (t) => ({
      ...t,
      incomes: { salary: 250000 },
      envelopes: { ...t.envelopes, [car]: 8000 },
      parts: { ...t.parts, transport: car },
    }))
    useSettings.getState().addBudget('2026-06')
    useSettings.getState().removeLine('envelopes', car, '2026-06')
    let after = useSettings.getState()
    expect(targetsFor(after, '2026-06').envelopes).not.toHaveProperty(car)
    expect(envelopeOf('transport', after, targetsFor(after, '2026-06'))).toBe('pleasure')
    expect(targetsFor(after, '2026-01').parts.transport).toBe(car)
    expect(after.envelopes?.some((e) => e.id === car)).toBe(true)

    useSettings.getState().removeLine('envelopes', car, '2026-01')
    after = useSettings.getState()
    expect(after.envelopes?.some((e) => e.id === car)).toBe(false)
  })

  it('une catégorie créée rejoint l’enveloppe par défaut', () => {
    receiveRemoteSettings(defaults)
    const id = useSettings.getState().addCategory('Sport')
    const after = useSettings.getState()
    expect(envelopeOf(id, after, targetsFor(after, '2026-01'))).toBe('pleasure')
  })
})
