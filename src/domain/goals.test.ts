import { describe, expect, it } from 'vitest'
import type { Account } from './accounts'
import { computeBase } from './budget'
import {
  cushionTarget,
  DEFAULT_GOALS,
  DEFAULT_SETTINGS,
  EMPTY_TARGETS,
  goalOf,
  goalTarget,
  type Settings,
  type Targets,
  withAccountRules,
} from './settings'
import { TEST_ACCOUNTS } from './testSettings'
import type { Transaction } from './types'

const tx = (id: string, over: Partial<Transaction>): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: '2026-03-10',
  date: '2026-03-10',
  budgetMonth: '2026-03',
  amount: -1000,
  kind: 'transfer',
  flow: 'internal',
  label: 'X',
  rawLabel: 'VIR X',
  isSalary: false,
  ...over,
})

const targets: Targets = { ...EMPTY_TARGETS, incomes: { salary: 300000 }, envelopes: { essential: 30000, pleasure: 20000 }, goals: { dca: 20000, livret: 10000 }, planned: {} }
// Comme un utilisateur : les règles des comptes livret et PEA, et une règle pour les intérêts.
const accounts = TEST_ACCOUNTS.filter((a) => a.type !== 'current')
const accountRules = withAccountRules({ ...DEFAULT_SETTINGS, accounts })!
const base: Settings = {
  ...DEFAULT_SETTINGS,
  accounts: TEST_ACCOUNTS,
  ...accountRules,
  rules: [{ id: 'int', categoryId: 'interest', contains: 'INTERETS' }, ...accountRules.rules],
  targetHistory: [{ from: '2026-01', targets }],
}
const line = (settings: Settings, list: Transaction[], id: string) =>
  computeBase(list, '2026-03', settings, new Set()).lines.find((l) => l.id === id)!

describe('objectifs d’épargne', () => {
  it('les deux objectifs par défaut reprennent les cibles d’avant', () => {
    expect(goalTarget('dca', targets)).toBe(20000)
    expect(goalTarget('livret', targets)).toBe(10000)
    expect(goalTarget('livret', { ...targets, goals: { livret: 15000 } })).toBe(15000)
    expect(cushionTarget(base, targets)).toBe(300000 - 50000 - 20000 - 10000)
  })

  it('mesurent ce que les règles y rattachent : mis de côté sur les livrets, investi sur les placements', () => {
    // 1 500 € du Livret A vers le PEA, via le compte courant et Trade Republic : quatre opérations.
    // Le côté livret reste de l'épargne ; le versement sur le PEA, un virement interne, ne compte pas.
    const move = [
      tx('livret', { account: 'livretA', amount: -150000, flow: 'external' }),
      tx('bourso-in', { account: 'bourso', amount: 150000 }),
      tx('tr-out', { account: 'tr', amount: -150000 }),
      tx('pea-in', { account: 'pea', amount: 150000, bankType: 'TRANSFER_IN' }),
      tx('achat', { account: 'pea', kind: 'trade', amount: -149900, fee: -100, flow: 'external' }),
      tx('interets', { account: 'livretA', kind: 'other', rawLabel: 'INTERETS 2025', amount: 900, flow: 'external' }),
    ]
    expect(line(base, move, 'livret')).toMatchObject({ name: 'Épargne', actual: -150000, target: 10000 })
    // L'achat compte, frais compris, qu'il vienne du plan d'investissement ou non.
    expect(line(base, move, 'dca')).toMatchObject({ name: 'Investissement', actual: 150000, target: 20000 })
    // La marge compte l'épargne à sa cible : le déplacement n'y change rien ; les intérêts sont un revenu.
    expect(computeBase(move, '2026-03', base, new Set()).cushion.left).toBe(900 - 20000 - 10000)
  })

  it('un compte rejoint l’objectif qu’il a choisi, sinon le premier de son type', () => {
    const ldds: Account = { id: 'boursobank:9', bank: 'boursobank', type: 'savings', name: 'LDDS', goal: 'precaution' }
    const withGoal: Settings = {
      ...base,
      accounts: [...TEST_ACCOUNTS, ldds],
      savingsGoals: [...DEFAULT_GOALS, { id: 'precaution', name: 'Précaution', type: 'savings' }],
      targetHistory: base.targetHistory.map((h) => ({ ...h, targets: { ...h.targets, goals: { ...h.targets.goals, precaution: 0 } } })),
    }
    // La règle créée pour le LDDS le rattache à son objectif.
    const settings: Settings = { ...withGoal, ...withAccountRules(withGoal) }
    expect(goalOf('livretA', settings)?.id).toBe('livret')
    expect(goalOf(ldds.id, settings)?.id).toBe('precaution')
    expect(goalOf('bourso', settings)).toBeUndefined()
    const list = [
      tx('a', { account: 'livretA', amount: 5000, flow: 'external' }),
      tx('b', { account: ldds.id, amount: 7000, flow: 'external' }),
    ]
    expect(line(settings, list, 'livret').actual).toBe(5000)
    expect(line(settings, list, 'precaution').actual).toBe(7000)
  })

  it('sans objectif de son type, un compte ne compte dans aucun', () => {
    const settings: Settings = { ...base, savingsGoals: [{ id: 'dca', name: 'Investissement', type: 'investment' }] }
    expect(goalOf('livretA', settings)).toBeUndefined()
    expect(computeBase([tx('a', { account: 'livretA', amount: 5000 })], '2026-03', settings, new Set()).lines.map((l) => l.id)).not.toContain('livret')
  })
})
