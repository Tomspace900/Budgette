import { describe, expect, it } from 'vitest'
import { categoryStyle } from './categoryStyle'
import { searchTransactions } from './search'
import { DEFAULT_SETTINGS } from './settings'
import type { Transaction } from './types'

const tx = (id: string, over: Partial<Transaction>): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: '2026-03-10',
  date: '2026-03-10',
  budgetMonth: '2026-03',
  amount: -1000,
  kind: 'card',
  flow: 'external',
  label: id,
  rawLabel: id,
  isSalary: false,
  ...over,
})

const all = [
  tx('cafe', { label: 'Café Dupont', rawLabel: 'CARTE SUMUP *CAFE DUPONT', amount: -4689, date: '2026-03-12' }),
  tx('ikea', { label: 'IKEA', rawLabel: 'CARTE IKEA', amount: -4600, date: '2026-03-02' }),
  tx('bistrot', { account: 'tr', label: 'LE BISTROT', rawLabel: 'LE BISTROT', mcc: '5812', amount: -1800, date: '2026-02-20', budgetMonth: '2026-02' }),
  tx('refund', { label: 'Remboursement Dupont', rawLabel: 'VIR DUPONT', kind: 'transfer', amount: 4689 }),
]
const classified = { ...DEFAULT_SETTINGS, assignments: { ikea: 'housing', bistrot: 'outings' } }
const ids = (query: string) => searchTransactions(all, classified, query).map((t) => t.id)

describe('recherche', () => {
  it('ignore la casse et les accents, du plus récent au plus ancien', () => {
    expect(ids('cafe')).toEqual(['cafe'])
    expect(ids('DUPONT')).toEqual(['cafe', 'refund'])
  })

  it('reconnaît un montant, exact ou en euros entiers, quel que soit le signe', () => {
    expect(ids('46,89')).toEqual(['cafe', 'refund'])
    expect(ids('46.89')).toEqual(['cafe', 'refund'])
    expect(ids('46')).toEqual(['cafe', 'refund', 'ikea'])
    expect(ids('46,8')).toEqual([])
  })

  it('cherche aussi par catégorie et par compte', () => {
    expect(ids('logement')).toEqual(['ikea'])
    expect(ids('restos')).toEqual(['bistrot'])
    expect(ids('trade republic')).toEqual(['bistrot'])
  })

  it('exige tous les mots', () => {
    expect(ids('dupont 46,89 cafe')).toEqual(['cafe'])
    expect(ids('dupont ikea')).toEqual([])
    expect(ids('   ')).toEqual([])
  })

  it('suit un classement manuel', () => {
    const settings = { ...DEFAULT_SETTINGS, assignments: { cafe: 'travel' } }
    expect(searchTransactions(all, settings, 'voyages').map((t) => t.id)).toEqual(['cafe'])
  })
})

describe('style des catégories', () => {
  it('donne une icône et une couleur par défaut aux catégories fournies', () => {
    for (const category of DEFAULT_SETTINGS.categories) {
      expect(categoryStyle(category).icon).not.toBe(category.id === 'misc' ? '' : 'Tag')
    }
    expect(categoryStyle({ id: 'housing' })).toEqual({ icon: 'Home', color: 'blue' })
  })

  it('respecte un choix enregistré et ignore une valeur inconnue', () => {
    expect(categoryStyle({ id: 'housing', icon: 'Wrench', color: 'red' })).toEqual({ icon: 'Wrench', color: 'red' })
    expect(categoryStyle({ id: 'housing', icon: 'Inconnue', color: 'fuchsia' })).toEqual({ icon: 'Home', color: 'blue' })
    expect(categoryStyle({ id: 'perso' })).toEqual({ icon: 'Tag', color: 'gray' })
    expect(categoryStyle(undefined)).toEqual({ icon: 'Tag', color: 'gray' })
  })
})
