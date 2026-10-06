import { describe, expect, it } from 'vitest'
import { computeMonth } from './budget'
import { DEFAULT_SETTINGS, NOT_PLANNED, type Settings } from './settings'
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

const settings: Settings = {
  ...DEFAULT_SETTINGS,
  startMonth: '2026-01',
  assignments: { courses: 'daily', resto: 'outings', mamie: 'giftsIn', vinted: 'otherIncome', canape: 'shopping', remb: 'outings' },
  rules: [{ id: 'paie', categoryId: 'salary', contains: 'paie' }],
  targetHistory: [
    {
      from: '2026-01',
      targets: { salary: 250000, envelope: 50000, envelopeGroceries: 30000, dca: 20000, livretProvision: 10000, planned: {} },
    },
  ],
}

const march = [
  tx('paie', { isSalary: true, kind: 'transfer', amount: 260000 }),
  tx('courses', { amount: -12000 }),
  tx('resto', { amount: -4000 }),
  tx('remb', { amount: 1500, kind: 'transfer' }),
  tx('mamie', { amount: 10000, kind: 'transfer' }),
  tx('vinted', { amount: 2500, kind: 'transfer' }),
  tx('interets', { account: 'tr', kind: 'interest', amount: 300 }),
  tx('saveback', { account: 'tr', kind: 'trade', bankType: 'SAVEBACK', amount: 400 }),
  tx('livret-interets', { account: 'livretA', kind: 'other', rawLabel: 'INTERETS 2025', amount: 900 }),
  tx('canape', { amount: -90000 }),
]

describe('autres revenus et épargne réelle', () => {
  const b = computeMonth(march, '2026-03', settings, new Set(['canape']))

  it('un autre revenu reste à part du salaire, un remboursement reste une dépense en moins', () => {
    // Courses et resto, moins le remboursement d'une part du resto.
    expect(b.envelope.spent).toBe(12000 + 4000 - 1500)
    expect(b.realSavings.otherIncome.transactions.map((t) => t.id)).toEqual([
      'mamie',
      'vinted',
      'interets',
      'saveback',
      'livret-interets',
    ])
    expect(b.realSavings.otherIncome.total).toBe(10000 + 2500 + 300 + 400 + 900)
    // Ni le cadeau ni la vente n'apparaissent dans les dépenses par catégorie.
    expect(b.categories.map((c) => c.id).sort()).toEqual(['daily', 'outings', 'shopping'])
    // Les intérêts du livret ne sont pas un versement.
    expect(b.lines.find((l) => l.id === 'livret')!.actual).toBe(0)
  })

  it('la marge compte tous les revenus, sans les exceptionnelles', () => {
    expect(b.cushion.left).toBe(260000 + 14100 - 14500 - 10000 - 20000)
    // La cible, elle, ne compte que le revenu prévu.
    expect(b.cushion.target).toBe(250000 - 50000 - 20000 - 10000)
  })

  it('une dépense lissée sur N mois compte comme N petites dépenses, une par mois à partir du sien', () => {
    const odd = [tx('velo', { amount: -100001, budgetMonth: '2026-03' })]
    const smoothed = { ...settings, smoothing: { velo: 12 } }
    const months = Array.from({ length: 14 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 1 + i, 1))
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
    })
    const budgets = months.map((m) => computeMonth(odd, m, smoothed, new Set()))
    const shares = budgets.map((b) => b.envelope.spent)
    // Rien avant mars, douze parts de mars à février, plus rien ensuite.
    expect(shares[0]).toBe(0)
    expect(shares.slice(1, 13).every((c) => c === 8333 || c === 8334)).toBe(true)
    expect(shares.slice(1, 13).reduce((s, c) => s + c, 0)).toBe(100001)
    expect(shares[13]).toBe(0)
    // Partout pour sa part : budget quotidien, catégorie, marge, épargne réelle.
    const [, march, april] = budgets
    const share = march.envelope.spent
    expect(march.categories.find((c) => c.id === 'misc')).toMatchObject({ actual: share, exceptional: 0 })
    expect(march.realSavings.spent).toBe(share)
    expect(march.cushion.left).toBe(-share - 30000)
    expect(march.smoothed.total).toBe(-share)
    // Une part par mois, la première à sa date, les suivantes le 1er.
    expect(april.envelope.transactions).toEqual([
      expect.objectContaining({ id: 'velo', date: '2026-04-01', budgetMonth: '2026-04', share: { index: 2, count: 12 } }),
    ])
    const three = ['2026-03', '2026-04', '2026-05', '2026-06'].map(
      (m) => computeMonth(odd, m, { ...settings, smoothing: { velo: 3 } }, new Set()).envelope.spent,
    )
    expect(three).toEqual([33334, 33333, 33334, 0])
  })

  it('une dépense prévue mensuelle lissée est passée pour sa part, sans être attendue en plus', () => {
    const planned: Settings = {
      ...settings,
      planned: [{ id: 'gym', name: 'Salle' }],
      plannedLinks: { abo: 'gym' },
      smoothing: { abo: 12 },
      targetHistory: [{ from: '2026-01', targets: { ...settings.targetHistory[0].targets, planned: { gym: 3000 } } }],
    }
    const b = computeMonth([tx('abo', { amount: -36000 })], '2026-03', planned, new Set())
    expect(b.lines.find((l) => l.id === 'gym')).toMatchObject({ actual: 3000, target: 3000 })
    expect(b.cushion.toCome.some((x) => x.id === 'gym')).toBe(false)
  })

  it("l'épargne réelle compte tous les revenus et toutes les dépenses", () => {
    const income = 260000 + 14100
    const spent = 14500 + 90000
    expect(b.realSavings).toMatchObject({ salary: 260000, spent, net: income - spent })
    expect(b.realSavings.rate).toBeCloseTo((income - spent) / income)
  })

  it("cumule l'épargne réelle depuis janvier de la même année", () => {
    const february = [tx('paie-fev', { isSalary: true, kind: 'transfer', amount: 250000, budgetMonth: '2026-02' })]
    const december = [tx('paie-dec', { isSalary: true, kind: 'transfer', amount: 250000, budgetMonth: '2025-12' })]
    const all = [...december, ...february, ...march]
    const year = computeMonth(all, '2026-03', settings, new Set(['canape'])).realSavings.year!
    expect(year.net).toBe(250000 + b.realSavings.net)
    expect(year.exceptional).toMatchObject({ total: -90000, transactions: [expect.objectContaining({ id: 'canape' })] })
    expect(year.rate).toBeCloseTo(year.net / (250000 + 274100))
  })
})

describe('dépenses prévues annuelles', () => {
  const yearly: Settings = {
    ...DEFAULT_SETTINGS,
    startMonth: '2026-01',
    planned: [...DEFAULT_SETTINGS.planned.filter((p) => p.id !== 'insurance'), { id: 'insurance', name: 'Assurance', period: 'yearly' }],
    plannedLinks: { assurance: 'insurance' },
    assignments: { assurance: 'housing' },
    targetHistory: [
      {
        from: '2026-01',
        targets: { salary: 250000, envelope: 0, envelopeGroceries: 0, dca: 0, livretProvision: 0, planned: { insurance: 36000 } },
      },
    ],
  }
  const pay = (m: string) => tx(`paie-${m}`, { isSalary: true, kind: 'transfer', amount: 250000, budgetMonth: m })
  const all = [
    pay('2026-01'),
    pay('2026-02'),
    pay('2026-03'),
    tx('assurance', { kind: 'directDebit', amount: -36000 }),
  ]

  const line = (b: ReturnType<typeof computeMonth>) => b.lines.find((l) => l.id === 'insurance')!

  it("chaque paiement se lisse de lui-même sur les douze mois qui commencent au sien, partout", () => {
    const months = ['2026-02', '2026-03', '2026-04', '2027-02', '2027-03'].map((m) => computeMonth(all, m, yearly, new Set()))
    expect(months.map((b) => line(b).actual)).toEqual([0, 3000, 3000, 3000, 0])
    expect(line(months[1])).toMatchObject({ target: 3000, yearly: { annual: 36000 } })
    expect(line(months[2]).transactions).toEqual([expect.objectContaining({ id: 'assurance', share: { index: 2, count: 12 } })])
    const [february, march] = months
    expect(march.cushion.left).toBe(250000 - 3000)
    expect(march.realSavings.spent).toBe(3000)
    expect(march.categories.find((c) => c.id === 'housing')!.actual).toBe(3000)
    // Sans paiement lissé sur le mois, rien n'est dépensé ; jamais « à venir ».
    expect(february.cushion.left).toBe(250000)
    expect(february.cushion.toCome.some((x) => x.id === 'insurance')).toBe(false)
  })

  it('payée en deux fois, chaque paiement garde ses douze mois : les parts se cumulent', () => {
    // 120 € par an : 40 € en septembre, 80 € en mars.
    const home: Settings = {
      ...yearly,
      targetHistory: [{ from: '2025-01', targets: { ...yearly.targetHistory[0].targets, planned: { insurance: 12000 } } }],
    }
    const payments = [
      tx('assurance', { date: '2025-09-10', budgetMonth: '2025-09', kind: 'directDebit', amount: -4000 }),
      tx('assurance-2', { date: '2026-03-10', budgetMonth: '2026-03', kind: 'directDebit', amount: -8000 }),
    ]
    const settings = { ...home, plannedLinks: { assurance: 'insurance', 'assurance-2': 'insurance' } }
    const actual = (m: string) => line(computeMonth(payments, m, settings, new Set())).actual
    expect([actual('2025-09'), actual('2026-02'), actual('2026-03'), actual('2026-09')]).toEqual([333, 333, 1000, 667])
    expect(line(computeMonth(payments, '2026-03', settings, new Set())).target).toBe(1000)
  })

  it("un lissage choisi sur l'opération passe avant celui de la dépense annuelle", () => {
    const b = computeMonth(all, '2026-03', { ...yearly, smoothing: { assurance: 3 } }, new Set())
    expect(line(b).actual).toBe(12000)
  })
})

describe('le budget suit la nature de la catégorie', () => {
  it('une paie rangée à la main en Salaire compte au revenu prévu, un virement rangé en dépense comme dépense', () => {
    const ops = [
      tx('paie', { amount: 270000, kind: 'transfer', label: 'MANTRA', rawLabel: 'VIR MANTRA' }),
      tx('interne', { amount: -5000, kind: 'transfer', flow: 'internal' }),
    ]
    const before = computeMonth(ops, '2026-03', settings, new Set())
    expect(before.realSavings.salary).toBe(0)
    expect(before.realSavings.otherIncome.total).toBe(270000)
    expect(before.envelope.spent).toBe(0)
    const after = computeMonth(ops, '2026-03', { ...settings, assignments: { paie: 'salary', interne: 'shopping' } }, new Set())
    expect(after.realSavings.salary).toBe(270000)
    expect(after.realSavings.otherIncome.total).toBe(0)
    expect(after.envelope.spent).toBe(5000)
  })

  it('un revenu non rattaché au revenu prévu reste un autre revenu, et compte quand même dans la marge', () => {
    const ops = [tx('paie', { amount: 270000, kind: 'transfer' })]
    const detached: Settings = {
      ...settings,
      categories: settings.categories.map((c) => (c.id === 'salary' ? { ...c, plannedId: undefined } : c)),
    }
    const b = computeMonth(ops, '2026-03', detached, new Set())
    expect(b.realSavings).toMatchObject({ salary: 0, otherIncome: { total: 270000 } })
    expect(b.cushion.left).toBe(270000 - 30000)
    expect(b.cushion.salaryToCome).toBe(250000)
  })
})

describe('essentiel et plaisir', () => {
  const ops = [
    tx('courses', { amount: -12000 }),
    tx('metro', { amount: -2000 }),
    tx('resto', { amount: -4000 }),
    tx('inconnu', { amount: -1000 }),
  ]
  const base: Settings = { ...settings, assignments: { courses: 'daily', metro: 'transport', resto: 'outings' } }
  const parts = (s: Settings) => computeMonth(ops, '2026-03', s, new Set()).envelope.parts

  it('courses, transports, santé… vont à l’essentiel ; sorties et Divers au plaisir', () => {
    expect(parts(base)).toMatchObject([
      { id: 'essential', name: 'Essentiel', actual: 14000, target: 30000 },
      { id: 'pleasure', name: 'Plaisir', actual: 5000, target: 20000 },
    ])
  })

  it('la part choisie sur une catégorie passe avant celle par défaut', () => {
    const categories = base.categories.map((c) => (c.id === 'transport' ? { ...c, part: 'pleasure' as const } : c))
    expect(parts({ ...base, categories }).map((p) => p.actual)).toEqual([12000, 7000])
  })
})

describe('dépense prévue d’une catégorie', () => {
  const holidays: Settings = {
    ...settings,
    planned: [{ id: 'holidays', name: 'Vacances', period: 'yearly' }],
    categories: settings.categories.map((c) => (c.id === 'travel' ? { ...c, plannedId: 'holidays' } : c)),
    assignments: { avion: 'travel', train: 'travel' },
    targetHistory: [{ from: '2026-01', targets: { ...settings.targetHistory[0].targets, planned: { holidays: 120000 } } }],
  }
  const ops = [tx('avion', { amount: -60000 }), tx('train', { amount: -6000 })]

  it('rattache ses opérations sans rattachement, lissées sur douze mois comme toute annuelle', () => {
    const b = computeMonth(ops, '2026-03', holidays, new Set())
    expect(b.lines.find((l) => l.id === 'holidays')).toMatchObject({ actual: 5500, target: 10000 })
    expect(b.envelope.spent).toBe(0)
  })

  it('un rattachement manuel, même « aucune », passe avant', () => {
    const b = computeMonth(ops, '2026-03', { ...holidays, plannedLinks: { train: NOT_PLANNED } }, new Set())
    expect(b.lines.find((l) => l.id === 'holidays')!.actual).toBe(5000)
    expect(b.envelope.spent).toBe(6000)
  })
})
