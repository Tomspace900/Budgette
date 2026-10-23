import { beforeEach, describe, expect, it, vi } from 'vitest'

// Le serveur est remplacé par un espion : on vérifie ce que le store lui envoie, et quand.
const mutation = vi.hoisted(() => vi.fn())
vi.mock('@/lib/convex', () => ({ mutate: mutation, reportSyncError: vi.fn() }))

import { DEFAULT_SETTINGS, lastTarget, targetsFor } from '@/domain/settings'
import { ensureAccountRules, receiveRemoteSettings, restoreSettings, snapshotSettings, useSettings } from './settings'

const { assignments: _assignments, plannedLinks: _plannedLinks, smoothing: _smoothing, ...defaults } = DEFAULT_SETTINGS
const saves = () => mutation.mock.calls.filter(([, args]) => 'settings' in args).map(([, args]) => args.settings)

beforeEach(async () => {
  vi.useFakeTimers()
  mutation.mockReset().mockResolvedValue(null)
  receiveRemoteSettings(null)
  await vi.runAllTimersAsync()
  mutation.mockClear()
})

describe('synchronisation des réglages', () => {
  it('ce qui vient du serveur est appliqué sans être renvoyé', async () => {
    receiveRemoteSettings({ ...defaults, startMonth: '2027-01' })
    await vi.runAllTimersAsync()
    expect(useSettings.getState().startMonth).toBe('2027-01')
    expect(saves()).toEqual([])
  })

  it('une base vierge donne les réglages par défaut', () => {
    receiveRemoteSettings({ ...defaults, startMonth: '2027-01' })
    receiveRemoteSettings(null)
    expect(useSettings.getState().startMonth).toBe(DEFAULT_SETTINGS.startMonth)
  })

  it('des modifications rapprochées partent en un seul envoi, complet', async () => {
    const { setProjection } = useSettings.getState()
    setProjection({ annualRate: 0.06 })
    setProjection({ annualRate: 0.07 })
    setProjection({ years: 20 })
    expect(saves()).toEqual([])
    await vi.runAllTimersAsync()
    expect(saves()).toHaveLength(1)
    expect(saves()[0].projection).toEqual({ annualRate: 0.07, years: 20, peaValue: null })
    expect(saves()[0].categories).toEqual(defaults.categories)
    expect(saves()[0]).not.toHaveProperty('assignments')
  })

  it("une mise à jour du serveur n'écrase pas une saisie en attente d'envoi", async () => {
    useSettings.getState().setProjection({ years: 20 })
    receiveRemoteSettings({ ...defaults, projection: { ...defaults.projection, years: 5 } })
    expect(useSettings.getState().projection.years).toBe(20)
    await vi.runAllTimersAsync()
    expect(saves()[0].projection.years).toBe(20)
    expect(useSettings.getState().projection.years).toBe(20)
  })

  it('un classement manuel ne déclenche pas d\'envoi des réglages', async () => {
    useSettings.getState().assign('tx1', 'shopping')
    await vi.runAllTimersAsync()
    expect(saves()).toEqual([])
    expect(mutation).toHaveBeenCalledWith(expect.anything(), { txId: 'tx1', categoryId: 'shopping', fromAi: undefined })
  })

  it('une règle sans dépense prévue part sans champ vide', async () => {
    useSettings.getState().addRule({ contains: 'EDF', categoryId: 'housing', plannedId: undefined })
    await vi.runAllTimersAsync()
    const rule = saves()[0].rules[0]
    expect(rule).toMatchObject({ contains: 'EDF', categoryId: 'housing' })
    expect('plannedId' in rule).toBe(false)
  })

  it('distingue deux règles enregistrées sous le même identifiant', async () => {
    const twin = { id: 'r-x', categoryId: 'misc', contains: 'A' }
    receiveRemoteSettings({ ...defaults, rules: [twin, { ...twin, contains: 'B' }, { ...twin, contains: 'C' }] })
    expect(useSettings.getState().rules.map((r) => r.id)).toEqual(['r-x', 'r-x-2', 'r-x-3'])
    await vi.runAllTimersAsync()
    expect(saves().map((s) => s.rules.map((r: { id: string }) => r.id))).toEqual([['r-x', 'r-x-2', 'r-x-3']])
  })

  it("retire les anciennes règles d'enseignes et réenregistre les réglages une fois", async () => {
    const mine = { id: 'a1b2c3d4', categoryId: 'outings', merchant: 'Le Perchoir' }
    const planned = { id: 'r-gas-edf', categoryId: 'housing', plannedId: 'gas', contains: 'EDF' }
    const keyword = { id: 'r-daily-monoprix', categoryId: 'daily', contains: 'MONOPRIX' }
    const mcc = { id: 'r-outings-mcc', categoryId: 'outings', mcc: ['5812'] }
    receiveRemoteSettings({ ...defaults, rules: [mine, planned, keyword, mcc] })
    expect(useSettings.getState().rules).toEqual([mine, planned])
    await vi.runAllTimersAsync()
    expect(saves().map((s) => s.rules)).toEqual([[mine, planned]])
    // Le serveur renvoie les réglages nettoyés : plus rien à réenregistrer.
    receiveRemoteSettings({ ...defaults, rules: [mine, planned] })
    await vi.runAllTimersAsync()
    expect(saves()).toHaveLength(1)
  })
})

describe('annulation d\'une suppression', () => {
  it('une catégorie supprimée revient avec ses règles et ses classements', async () => {
    const state = useSettings.getState()
    const id = state.addCategory('Vacances')
    const location = state.addPlanned('Location')
    state.addRule({ contains: 'CAMPING', categoryId: id })
    state.addRule({ contains: 'GITE', categoryId: id, plannedId: location })
    state.assign('tx1', id)
    await vi.runAllTimersAsync()
    const before = snapshotSettings()

    useSettings.getState().removeCategory(id)
    expect(useSettings.getState().categories.some((c) => c.id === id)).toBe(false)
    expect(useSettings.getState().assignments).not.toHaveProperty('tx1')
    // La règle qui rattache à une dépense prévue reste, en « Divers » ; l'autre disparaît.
    expect(useSettings.getState().rules.filter((r) => r.contains === 'CAMPING' || r.contains === 'GITE')).toEqual([
      expect.objectContaining({ contains: 'GITE', categoryId: 'misc', plannedId: location }),
    ])

    mutation.mockClear()
    restoreSettings(before)
    await vi.runAllTimersAsync()
    const after = useSettings.getState()
    expect(after.categories).toEqual(before.categories)
    expect(after.rules).toEqual(before.rules)
    expect(after.planned).toEqual(before.planned)
    expect(after.assignments).toEqual(before.assignments)
    // Le classement effacé sur le serveur y est réécrit, et les réglages repartent.
    expect(mutation.mock.calls.some(([, args]) => args.txId === 'tx1' && args.categoryId === id)).toBe(true)
    expect(saves().at(-1).categories).toEqual(before.categories)
  })
})

describe('périodicité des dépenses prévues', () => {
  it('passer en annuelle convertit les cibles sans changer la part mensuelle', async () => {
    useSettings.setState({ planned: [{ id: 'insurance', name: 'Assurances' }] })
    const state = useSettings.getState()
    state.setTargets('2026-01', (t) => ({ ...t, planned: { ...t.planned, insurance: 3000 } }))
    state.setTargets('2026-06', (t) => ({ ...t, planned: { ...t.planned, insurance: 3500 } }))
    useSettings.getState().setPlannedPeriod('insurance', 'yearly')
    const after = useSettings.getState()
    expect(after.planned.find((p) => p.id === 'insurance')?.period).toBe('yearly')
    expect(after.targetHistory.filter((h) => h.from >= '2026-01').map((h) => h.targets.planned.insurance)).toEqual([36000, 42000])
    useSettings.getState().setPlannedPeriod('insurance', 'monthly')
    expect(useSettings.getState().targetHistory.filter((h) => h.from >= '2026-01').map((h) => h.targets.planned.insurance)).toEqual([3000, 3500])
    await vi.runAllTimersAsync()
  })
})

describe('catégories indispensables', () => {
  it('celles qui manquent à des réglages enregistrés sont rajoutées et réenregistrées', async () => {
    receiveRemoteSettings({ ...defaults, categories: defaults.categories.filter((c) => c.id !== 'misc' && c.id !== 'internal') })
    expect(useSettings.getState().categories.map((c) => c.id)).toEqual(expect.arrayContaining(['misc', 'internal']))
    await vi.runAllTimersAsync()
    expect(saves().at(-1).categories.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(['misc', 'internal']))
  })

  it('les autres se suppriment, celles-ci non', async () => {
    receiveRemoteSettings(defaults)
    useSettings.getState().removeCategory('misc')
    useSettings.getState().removeCategory('salary')
    const ids = useSettings.getState().categories.map((c) => c.id)
    expect(ids).toContain('misc')
    expect(ids).not.toContain('salary')
    await vi.runAllTimersAsync()
  })

  it('l’ancienne nature « salaire » est réenregistrée en revenu', async () => {
    const categories = defaults.categories.map((c) => (c.id === 'salary' ? { id: 'salary', name: 'Salaire', builtin: true, nature: 'salary' as const } : c))
    receiveRemoteSettings({ ...defaults, categories })
    await vi.runAllTimersAsync()
    expect(saves().at(-1).categories.find((c: { id: string }) => c.id === 'salary')).toEqual({ id: 'salary', name: 'Salaire', builtin: true, nature: 'income' })
  })
})

describe('règles des comptes', () => {
  it('un livret déclaré reçoit sa règle, enregistrée', async () => {
    receiveRemoteSettings({ ...defaults, accounts: [{ id: 'livretA', bank: 'boursobank', type: 'savings', name: 'Livret A' }] })
    ensureAccountRules()
    expect(useSettings.getState().rules[0]).toEqual({ id: 'account-livretA', account: 'livretA', categoryId: 'savings', plannedId: 'livret' })
    await vi.runAllTimersAsync()
    expect(saves().at(-1).accountRules).toEqual(['livretA'])
    ensureAccountRules()
    expect(useSettings.getState().rules.filter((r) => r.account === 'livretA')).toHaveLength(1)
    await vi.runAllTimersAsync()
  })
})

describe('lignes de chaque budget', () => {
  it('une ligne retirée d’un budget reste dans les autres, et reste disponible retirée du dernier ; supprimée partout, elle part', async () => {
    receiveRemoteSettings(defaults)
    const state = useSettings.getState()
    const gym = state.addPlanned('Sport')
    state.addRule({ contains: 'FITNESS', categoryId: 'leisure', plannedId: gym })
    state.setTargets('2026-01', (t) => ({ ...t, planned: { ...t.planned, [gym]: 3000 } }))
    useSettings.getState().addBudget('2026-06')

    useSettings.getState().removeLine('planned', gym, '2026-06')
    let after = useSettings.getState()
    expect(after.planned.some((p) => p.id === gym)).toBe(true)
    // Reprise ailleurs, au montant du budget qui la porte encore.
    expect(lastTarget(after, 'planned', gym)).toBe(3000)
    expect(targetsFor(after, '2026-06').planned).not.toHaveProperty(gym)
    expect(targetsFor(after, '2026-01').planned[gym]).toBe(3000)

    // Retirée du dernier budget qui la portait, elle reste, prête à être reprise.
    useSettings.getState().removeLine('planned', gym, '2026-01')
    after = useSettings.getState()
    expect(after.planned.some((p) => p.id === gym)).toBe(true)
    expect(targetsFor(after, '2026-01').planned).not.toHaveProperty(gym)
    expect(mutation).not.toHaveBeenCalledWith(expect.anything(), { field: 'planned', id: gym })

    useSettings.getState().deleteLine('planned', gym)
    after = useSettings.getState()
    expect(after.planned.some((p) => p.id === gym)).toBe(false)
    expect(after.rules.find((r) => r.contains === 'FITNESS')).not.toHaveProperty('plannedId')
    expect(mutation).toHaveBeenCalledWith(expect.anything(), { field: 'planned', id: gym })
    await vi.runAllTimersAsync()
  })

  it('un budget supprimé garde les lignes qu’il était seul à porter', async () => {
    receiveRemoteSettings(defaults)
    useSettings.getState().setTargets('2026-01', (t) => ({ ...t, incomes: { ...t.incomes, salary: 250000 } }))
    useSettings.getState().addBudget('2026-06')
    const gym = useSettings.getState().addPlanned('Sport')
    useSettings.getState().setTargets('2026-06', (t) => ({ ...t, planned: { ...t.planned, [gym]: 3000 } }))

    useSettings.getState().removeBudget('2026-06')
    const after = useSettings.getState()
    expect(after.planned.some((p) => p.id === gym)).toBe(true)
    expect(lastTarget(after, 'planned', gym)).toBe(0)
    expect(after.incomes?.map((i) => i.id)).toEqual(['salary'])
    await vi.runAllTimersAsync()
  })
})

describe('enveloppes et revenus prévus', () => {
  it('une enveloppe supprimée confie ses catégories à la première restante ; la dernière reste', async () => {
    receiveRemoteSettings(defaults)
    const { addEnvelope, updateCategory, removeEnvelope } = useSettings.getState()
    const car = addEnvelope('Voiture')
    updateCategory('transport', { part: car })
    removeEnvelope(car)
    expect(useSettings.getState().categories.find((c) => c.id === 'transport')?.part).toBe('essential')
    removeEnvelope('essential')
    removeEnvelope('pleasure')
    expect(useSettings.getState().envelopes).toEqual([{ id: 'pleasure', name: 'Plaisir' }])
    expect(useSettings.getState().categories.filter((c) => c.part === 'essential')).toEqual([])
    await vi.runAllTimersAsync()
  })

  it('une catégorie créée rejoint l’enveloppe de Divers', async () => {
    receiveRemoteSettings(defaults)
    const id = useSettings.getState().addCategory('Sport')
    expect(useSettings.getState().categories.find((c) => c.id === id)?.part).toBe('pleasure')
    await vi.runAllTimersAsync()
  })

  it('un revenu prévu supprimé laisse ses catégories en autres revenus et cède la référence', async () => {
    receiveRemoteSettings(defaults)
    const { addIncome, removeIncome } = useSettings.getState()
    const caf = addIncome('CAF')
    removeIncome('salary')
    const state = useSettings.getState()
    expect(state.referenceIncome).toBe(caf)
    expect(state.categories.find((c) => c.id === 'salary')?.plannedId).toBeUndefined()
    await vi.runAllTimersAsync()
  })
})
