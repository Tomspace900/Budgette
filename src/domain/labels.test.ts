import { describe, expect, it } from 'vitest'
import { renamed, shownLabel, withNaming } from './labels'
import type { Transaction } from './types'

const t: Transaction = {
  id: 'a',
  account: 'bourso',
  bookedOn: '2026-09-10',
  date: '2026-09-10',
  budgetMonth: '2026-09',
  amount: -1199,
  kind: 'card',
  flow: 'external',
  label: 'PAYPAL *STEAMGAMES',
  rawLabel: 'CARTE 09/09/26 PAYPAL *STEAMGAMES',
  isSalary: false,
}

describe('libellés choisis', () => {
  it('affiche le libellé choisi, sinon l’enseigne reconnue, sinon celui du relevé', () => {
    const unknown = { ...t, label: 'CHEZ BARNABE', rawLabel: 'CARTE 09/09/26 CHEZ BARNABE' }
    expect(shownLabel(unknown)).toBe('CHEZ BARNABE')
    expect(shownLabel(t)).toBe('Steam')
    expect(shownLabel({ ...t, customLabel: 'Jeux Steam' })).toBe('Jeux Steam')
  })

  it('pose libellés et descriptions sur les opérations annotées seulement', () => {
    const other = { ...t, id: 'b' }
    const [named, plain] = withNaming([t, other], new Map([['a', { label: 'Steam', description: 'jeux vidéo' }]]))
    expect(named).toMatchObject({ label: 'PAYPAL *STEAMGAMES', customLabel: 'Steam', description: 'jeux vidéo' })
    expect(plain).toBe(other)
  })

  it('change, garde ou efface un libellé et une description', () => {
    const named = renamed(t, { label: '  Steam  ', description: 'jeux vidéo' })
    expect(named).toMatchObject({ customLabel: 'Steam', description: 'jeux vidéo' })
    expect(renamed(named, { description: 'boutique de jeux' })).toMatchObject({ customLabel: 'Steam', description: 'boutique de jeux' })
    const cleared = renamed(named, { label: null, description: '' })
    expect(cleared).toEqual(t)
  })
})
