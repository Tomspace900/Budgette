import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, targetsFor, upgradeSettings } from './settings'

describe('mise à niveau des réglages', () => {
  // Format de la version 2 : catégories par compte, cibles rangées par catégorie.
  const v2 = {
    startMonth: '2026-11',
    categories: [{ id: 'mine', name: 'Perso', account: 'bourso' }],
    rules: [{ id: 'u1', account: 'bourso', categoryId: 'mine', contains: 'IKEA' }],
    assignments: { x: 'mine' },
    targetHistory: [
      {
        from: '2026-01',
        targets: {
          salary: 280000,
          envelope: 50000,
          dca: 30000,
          livretProvision: 25000,
          categories: { rent: 100000, transport: 9000, groceries: 30000, outings: 20000 },
        },
      },
    ],
  }

  it('conserve les cibles chiffrées et repart des catégories par défaut', () => {
    const upgraded = upgradeSettings(v2, 2)
    expect(upgraded.startMonth).toBe('2026-11')
    expect(upgraded.categories).toEqual(DEFAULT_SETTINGS.categories)
    expect(upgraded.assignments).toEqual({})
    const targets = targetsFor(upgraded, '2026-09')
    expect(targets).toMatchObject({ salary: 280000, envelope: 50000, envelopeGroceries: 30000 })
    expect(targets.lines).toMatchObject({ rent: 100000, commute: 9000, gas: 0 })
  })

  it('ne touche pas à des réglages déjà à jour', () => {
    expect(upgradeSettings(DEFAULT_SETTINGS, 3)).toBe(DEFAULT_SETTINGS)
  })
})
