import { describe, expect, it } from 'vitest'
import { isLegacySettings, type LegacySettings, migrateAssignment, migrateSettings } from './migrate'
import {
  DEFAULT_SETTINGS,
  INTERNAL,
  INTEREST,
  INVESTMENT,
  NOT_PLANNED,
  resolveCategory,
  SALARY,
  SAVINGS,
  type Settings,
  type StoredSettings,
} from './settings'
import type { Transaction } from './types'

const tx = (over: Partial<Transaction>): Transaction => ({
  id: 'x',
  account: 'bourso',
  bookedOn: '2026-09-10',
  date: '2026-09-10',
  budgetMonth: '2026-09',
  amount: -1000,
  kind: 'directDebit',
  flow: 'external',
  label: 'X',
  rawLabel: 'X',
  isSalary: false,
  ...over,
})

describe('catégorie de chaque opération', () => {
  it('toute opération en a une, système quand l’opération l’impose', () => {
    const cases: [Partial<Transaction>, string][] = [
      [{ flow: 'internal', kind: 'transfer' }, INTERNAL],
      [{ isSalary: true, kind: 'transfer', amount: 250000 }, SALARY],
      [{ account: 'tr', kind: 'interest', amount: 50 }, INTEREST],
      [{ account: 'livretA', kind: 'other', rawLabel: 'INTERETS 2025', amount: 4000 }, INTEREST],
      [{ account: 'pea', kind: 'trade' }, INVESTMENT],
      [{ account: 'livretA', kind: 'other' }, SAVINGS],
    ]
    for (const [over, categoryId] of cases) {
      expect(resolveCategory(tx(over), DEFAULT_SETTINGS)).toEqual({ categoryId, source: 'system' })
    }
  })

  it('une catégorie système ne se choisit pas, ni à la main ni par une règle', () => {
    const t = tx({ rawLabel: 'PRLV DIVERS' })
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      assignments: { x: SALARY },
      rules: [{ id: 'u', categoryId: INVESTMENT, contains: 'DIVERS' }, ...DEFAULT_SETTINGS.rules],
    }
    expect(resolveCategory(t, settings)).toEqual({ categoryId: 'misc', source: 'default' })
  })

  it('une dépense prévue s’ajoute à la catégorie sans la remplacer', () => {
    const t = tx({ rawLabel: 'PRLV SEPA EDF' })
    expect(resolveCategory(t, DEFAULT_SETTINGS)).toMatchObject({ categoryId: 'housing', plannedId: 'gas', source: 'rule' })
    // Reclassée à la main, elle reste rattachée à sa dépense prévue.
    const manual = { ...DEFAULT_SETTINGS, assignments: { x: 'subscriptions' } }
    expect(resolveCategory(t, manual)).toMatchObject({ categoryId: 'subscriptions', plannedId: 'gas', source: 'manual' })
  })

  it('le rattachement se choisit ou se retire à la main', () => {
    const t = tx({ rawLabel: 'PRLV SEPA EDF' })
    const detached = { ...DEFAULT_SETTINGS, plannedLinks: { x: NOT_PLANNED } }
    expect(resolveCategory(t, detached).plannedId).toBeUndefined()
    const linked = { ...DEFAULT_SETTINGS, plannedLinks: { x: 'rent' } }
    expect(resolveCategory(t, linked)).toMatchObject({ categoryId: 'housing', plannedId: 'rent' })
  })

  it('les dépenses prévues n’existent que sur le compte courant', () => {
    const t = tx({ account: 'tr', kind: 'card', rawLabel: 'EDF' })
    expect(resolveCategory(t, DEFAULT_SETTINGS)).toMatchObject({ categoryId: 'housing' })
    expect(resolveCategory(t, DEFAULT_SETTINGS).plannedId).toBeUndefined()
  })
})

describe('conversion du format précédent', () => {
  const { assignments: _a, plannedLinks: _p, ...current } = DEFAULT_SETTINGS
  const legacy: LegacySettings = {
    ...current,
    categories: current.categories.filter((c) => c.id !== SALARY && c.id !== INTERNAL),
    planned: undefined,
    lines: [
      { id: 'rent', name: 'Loyer', categoryId: 'housing' },
      { id: 'old', name: 'Poste sans catégorie', categoryId: 'deleted' },
    ],
    rules: [
      { id: 'u1', lineId: 'rent', contains: 'MARTIN' },
      { id: 'u2', categoryId: 'outings', contains: 'BISTROT' },
      { id: 'u3', lineId: 'gone', contains: 'FANTOME' },
    ],
    targetHistory: [{ from: '2026-01', targets: { ...current.targetHistory[0].targets, planned: undefined, lines: { rent: 80000 } } }],
  }

  it('reconnaît l’ancien format', () => {
    expect(isLegacySettings(legacy)).toBe(true)
    expect(isLegacySettings(current)).toBe(false)
  })

  it('les postes deviennent des dépenses prévues, leurs règles gardent leur catégorie', () => {
    const migrated = migrateSettings(legacy)
    expect(migrated.planned).toEqual([
      { id: 'rent', name: 'Loyer' },
      { id: 'old', name: 'Poste sans catégorie' },
    ])
    expect(migrated.rules).toEqual([
      { id: 'u1', categoryId: 'housing', plannedId: 'rent', contains: 'MARTIN' },
      { id: 'u2', categoryId: 'outings', contains: 'BISTROT' },
    ])
    expect(migrated.targetHistory[0].targets.planned).toEqual({ rent: 80000 })
    expect(migrated.targetHistory[0].targets).not.toHaveProperty('lines')
    expect(migrated).not.toHaveProperty('lines')
    expect(migrated.categories.map((c) => c.id)).toEqual(expect.arrayContaining([SALARY, INTERNAL]))
  })

  it('des réglages déjà convertis ressortent à l’identique', () => {
    const migrated: StoredSettings = migrateSettings(legacy)
    expect(migrateSettings(migrated)).toEqual(migrated)
    expect(migrateSettings(current)).toEqual(current)
  })

  it('un classement manuel sur un poste devient sa catégorie plus le rattachement', () => {
    expect(migrateAssignment(legacy, 'rent')).toEqual({ assignment: 'housing', planned: 'rent' })
    expect(migrateAssignment(legacy, 'old')).toEqual({ assignment: 'misc', planned: 'old' })
    expect(migrateAssignment(legacy, 'outings')).toEqual({ assignment: 'outings' })
    expect(migrateAssignment(legacy, undefined)).toEqual({ assignment: undefined })
  })
})
