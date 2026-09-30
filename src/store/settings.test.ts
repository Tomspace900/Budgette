import { beforeEach, describe, expect, it, vi } from 'vitest'

// Le serveur est remplacé par un espion : on vérifie ce que le store lui envoie, et quand.
const mutation = vi.hoisted(() => vi.fn())
vi.mock('@/lib/convex', () => ({ mutate: mutation, reportSyncError: vi.fn() }))

import { DEFAULT_SETTINGS } from '@/domain/settings'
import { receiveRemoteSettings, useSettings } from './settings'

const { assignments: _assignments, ...defaults } = DEFAULT_SETTINGS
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
    expect(mutation).toHaveBeenCalledWith(expect.anything(), { txId: 'tx1', targetId: 'shopping', fromAi: undefined })
  })

  it('une règle visant un poste part sans champ vide', async () => {
    useSettings.getState().addRule({ contains: 'EDF', lineId: 'gas', categoryId: undefined })
    await vi.runAllTimersAsync()
    const rule = saves()[0].rules[0]
    expect(rule).toMatchObject({ contains: 'EDF', lineId: 'gas' })
    expect('categoryId' in rule).toBe(false)
  })

  it('distingue deux règles enregistrées sous le même identifiant', () => {
    const twin = { id: 'r-x', categoryId: 'misc', contains: 'A' }
    receiveRemoteSettings({ ...defaults, rules: [twin, { ...twin, contains: 'B' }, { ...twin, contains: 'C' }] })
    expect(useSettings.getState().rules.map((r) => r.id)).toEqual(['r-x', 'r-x-2', 'r-x-3'])
  })
})
