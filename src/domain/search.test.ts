import { describe, expect, it } from 'vitest'
import { categoryStyle } from './categoryStyle'
import { parseQuery, searchTransactions, textWords } from './search'
import { DEFAULT_SETTINGS } from './settings'
import { TEST_ACCOUNTS } from './testSettings'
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
const classified = { ...DEFAULT_SETTINGS, accounts: TEST_ACCOUNTS, assignments: { ikea: 'housing', bistrot: 'outings' } }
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

describe('analyse de la requête', () => {
  const parse = (query: string) => parseQuery(query, '2026-10')
  const amount = (query: string) => parse(query).amounts.map(({ min, max }) => [min, max])

  it('garde un nombre seul exact ou en euros entiers', () => {
    expect(amount('46')).toEqual([[4600, 4699]])
    expect(amount('46,89')).toEqual([[4689, 4689]])
    expect(amount('46.8')).toEqual([[4680, 4680]])
    expect(amount('-46')).toEqual([[4600, 4699]])
  })

  it('lit les comparaisons, strictes ou non, avec virgule ou point', () => {
    expect(amount('>46')).toEqual([[4601, Infinity]])
    expect(amount('>=46')).toEqual([[4600, Infinity]])
    expect(amount('<46')).toEqual([[0, 4599]])
    expect(amount('<=46,5')).toEqual([[0, 4650]])
    expect(amount('>46.89')).toEqual([[4690, Infinity]])
  })

  it('lit les plages, bornes incluses et dans n’importe quel ordre', () => {
    expect(amount('46-100')).toEqual([[4600, 10000]])
    expect(amount('46..100')).toEqual([[4600, 10000]])
    expect(amount('100-46,5')).toEqual([[4650, 10000]])
    expect(amount('46.5..100')).toEqual([[4650, 10000]])
  })

  it('ignore les espaces autour des opérateurs', () => {
    expect(amount('> 46')).toEqual([[4601, Infinity]])
    expect(amount('>=  46')).toEqual([[4600, Infinity]])
    expect(amount('46 - 100')).toEqual([[4600, 10000]])
    expect(amount('46 .. 100')).toEqual([[4600, 10000]])
  })

  it('lit le sens, au singulier comme au pluriel, accents facultatifs', () => {
    const sign = (query: string) => parse(query).signs.map((s) => s.sign)
    for (const word of ['débit', 'debits', 'Dépense', 'depenses']) expect(sign(word)).toEqual(['debit'])
    for (const word of ['crédit', 'Credits', 'entrée', 'entrees', 'revenu', 'Revenus']) expect(sign(word)).toEqual(['credit'])
    expect(parse('credit agricole')).toMatchObject({ signs: [{ word: 'credit', sign: 'credit' }], words: ['agricole'] })
  })

  it('situe un mois sans année au dernier écoulé', () => {
    expect(parse('mars').periods).toEqual(['2026-03'])
    expect(parse('octobre').periods).toEqual(['2026-10'])
    expect(parse('novembre').periods).toEqual(['2025-11'])
    expect(parse('Août').periods).toEqual(['2026-08'])
    expect(parse('mars 2025').periods).toEqual(['2025-03'])
    expect(parse('en mars').periods).toEqual(['2026-03'])
    expect(parse('2025-12').periods).toEqual(['2025-12'])
    expect(parse('en 2025').periods).toEqual(['2025'])
    expect(parse('mars avril').periods).toEqual(['2026-03', '2026-04'])
  })

  it('garde une année seule comme montant', () => {
    expect(parse('2025')).toMatchObject({ periods: [], amounts: [{ word: '2025', min: 202500, max: 202599 }] })
  })

  it('lit les champs ciblés', () => {
    expect(parse('cat:Restos compte:livret catégorie:santé')).toMatchObject({
      categories: ['restos', 'sante'],
      accounts: ['livret'],
      words: [],
    })
  })

  it('combine le tout', () => {
    expect(parse('débits > 46 mars cat:restos bistrot')).toEqual({
      words: ['bistrot'],
      amounts: [{ word: '>46', min: 4601, max: Infinity }],
      signs: [{ word: 'debits', sign: 'debit' }],
      periods: ['2026-03'],
      categories: ['restos'],
      accounts: [],
    })
  })

  it('retombe en texte sur ce qui ne se lit pas', () => {
    expect(parse('>abc <=').words).toEqual(['>abc', '<='])
    expect(parse('46,891').words).toEqual(['46,891'])
    expect(parse('cat: foo:bar').words).toEqual(['cat:', 'foo:bar'])
    expect(parse('en').words).toEqual(['en'])
    expect(parse('2026-13').amounts).toEqual([{ word: '2026-13', min: 1300, max: 202600 }])
    expect(parse('>-46').words).toEqual(['>-46'])
  })

  it('garde d’un libellé les seuls mots cherchés tels quels', () => {
    expect(textWords('CB Le Mars Bar 2  Crédits')).toBe('CB Le Bar')
  })
})

describe('recherche structurée', () => {
  it('filtre par montant, en valeur absolue', () => {
    expect(ids('>46')).toEqual(['cafe', 'refund'])
    expect(ids('>=46')).toEqual(['cafe', 'refund', 'ikea'])
    expect(ids('<46')).toEqual(['bistrot'])
    expect(ids('18-46')).toEqual(['ikea', 'bistrot'])
  })

  it('filtre débits et crédits', () => {
    expect(ids('crédits')).toEqual(['refund'])
    expect(ids('débits dupont')).toEqual(['cafe'])
    expect(ids('revenu')).toEqual(['refund'])
  })

  it('garde le mot du sens cherchable dans le texte', () => {
    const loan = tx('loan', { label: 'ECHEANCE CREDIT', amount: -30000, date: '2026-03-05' })
    const bank = tx('bank', { label: 'CREDIT AGRICOLE', amount: -1500, date: '2026-03-04' })
    const found = (query: string) => searchTransactions([...all, loan, bank], classified, query).map((t) => t.id)
    expect(found('crédit')).toEqual(['refund', 'loan', 'bank'])
    expect(found('credit agricole')).toEqual(['bank'])
    expect(found('débits')).toEqual(['cafe', 'loan', 'bank', 'ikea', 'bistrot'])
  })

  it('filtre par mois budgétaire', () => {
    expect(ids('février')).toEqual(['bistrot'])
    expect(ids('2026-03 >46')).toEqual(['cafe', 'refund'])
    expect(ids('en 2025')).toEqual([])
    expect(ids('mars février <20')).toEqual(['bistrot'])
  })

  it('filtre par catégorie, ligne du budget et compte', () => {
    expect(ids('cat:logem')).toEqual(['ikea'])
    expect(ids('cat:restos')).toEqual(['bistrot'])
    expect(ids('cat:ement')).toEqual([])
    expect(ids('compte:trade')).toEqual(['bistrot'])
    expect(ids('compte:trade cat:logement')).toEqual([])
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
