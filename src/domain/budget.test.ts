import { describe, expect, it } from 'vitest'
import { computeMonth } from './budget'
import { formatPeriod } from './budgetMonth'
import {
  budgetPeriods,
  budgetStart,
  DEFAULT_SETTINGS,
  EMPTY_TARGETS,
  periodAt,
  type Settings,
  targetsFor,
  trackingStart,
  withMovedBudget,
  withNewBudget,
  withoutBudget,
} from './settings'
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
  rules: [{ id: 'paie', categoryId: 'salary', plannedId: 'salary', contains: 'paie' }],
  targetHistory: [
    {
      from: '2026-01',
      targets: {
        ...EMPTY_TARGETS,
        incomes: { salary: 250000 },
        envelopes: { essential: 30000, pleasure: 20000 },
        goals: { dca: 20000, livret: 10000 },
        planned: {},
        parts: DEFAULT_SETTINGS.targetHistory[0].targets.parts,
        defaultEnvelope: 'pleasure',
      },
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
  })

  it("l'épargne réelle compte tous les revenus et toutes les dépenses", () => {
    const income = 260000 + 14100
    const spent = 14500 + 90000
    expect(b.realSavings).toMatchObject({ expectedIncome: 260000, spent, net: income - spent })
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
        targets: { ...EMPTY_TARGETS, incomes: { salary: 250000 }, envelopes: {}, goals: { dca: 0, livret: 0 }, planned: { insurance: 36000 } },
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
  it('une paie rangée à la main en Salaire et rattachée au revenu prévu y compte, un virement rangé en dépense comme dépense', () => {
    const ops = [
      tx('paie', { amount: 270000, kind: 'transfer', label: 'MANTRA', rawLabel: 'VIR MANTRA' }),
      tx('interne', { amount: -5000, kind: 'transfer', flow: 'internal' }),
    ]
    const before = computeMonth(ops, '2026-03', settings, new Set())
    expect(before.realSavings.expectedIncome).toBe(0)
    expect(before.realSavings.otherIncome.total).toBe(270000)
    expect(before.envelope.spent).toBe(0)
    const classified = { ...settings, assignments: { paie: 'salary', interne: 'shopping' } }
    // La catégorie seule ne rattache à aucun revenu prévu.
    expect(computeMonth(ops, '2026-03', classified, new Set()).realSavings.expectedIncome).toBe(0)
    const after = computeMonth(ops, '2026-03', { ...classified, plannedLinks: { paie: 'salary' } }, new Set())
    expect(after.realSavings.expectedIncome).toBe(270000)
    expect(after.realSavings.otherIncome.total).toBe(0)
    expect(after.envelope.spent).toBe(5000)
  })

  it('un revenu non rattaché au revenu prévu reste un autre revenu, et compte quand même dans la marge', () => {
    const ops = [tx('paie', { amount: 270000, kind: 'transfer' })]
    const detached: Settings = { ...settings, rules: [{ id: 'paie', categoryId: 'salary', contains: 'paie' }] }
    const b = computeMonth(ops, '2026-03', detached, new Set())
    expect(b.realSavings).toMatchObject({ expectedIncome: 0, otherIncome: { total: 270000 } })
    expect(b.cushion.left).toBe(270000 - 30000)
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

  it('l’enveloppe choisie pour une catégorie dans le budget passe avant celle par défaut', () => {
    const targets = base.targetHistory[0].targets
    const moved = { ...targets, parts: { ...targets.parts, transport: 'pleasure' } }
    expect(parts({ ...base, targetHistory: [{ from: '2026-01', targets: moved }] }).map((p) => p.actual)).toEqual([12000, 7000])
  })

  it('une catégorie sans enveloppe dans le budget va dans l’enveloppe par défaut', () => {
    const targets = base.targetHistory[0].targets
    const { transport: _, ...parts_ } = targets.parts
    const without = { ...targets, parts: parts_, defaultEnvelope: 'pleasure' }
    expect(parts({ ...base, targetHistory: [{ from: '2026-01', targets: without }] }).map((p) => p.actual)).toEqual([12000, 7000])
  })
})

describe('dépenses prévues', () => {
  const withPlanned: Settings = {
    ...settings,
    planned: [{ id: 'transports', name: 'Transports' }],
    // Un lien d'avant laissé sur la catégorie n'a plus d'effet.
    categories: settings.categories.map((c) => (c.id === 'travel' ? { ...c, plannedId: 'transports' } : c)),
    rules: [...settings.rules, { id: 'tgv', categoryId: 'transport', plannedId: 'transports', contains: 'TGV' }],
    assignments: { tgv: 'transport', avion: 'travel' },
    targetHistory: [{ from: '2026-01', targets: { ...settings.targetHistory[0].targets, planned: { transports: 10000 } } }],
  }

  it('ne reçoivent que ce que les règles et les choix manuels y rattachent', () => {
    const ops = [tx('tgv', { amount: -7900, rawLabel: 'TGV MAX' }), tx('avion', { amount: -60000 })]
    const b = computeMonth(ops, '2026-03', withPlanned, new Set())
    expect(b.lines.find((l) => l.id === 'transports')).toMatchObject({ actual: 7900, target: 10000 })
    expect(b.envelope.spent).toBe(60000)
  })
})

describe('enveloppes', () => {
  const ops = [tx('courses', { amount: -12000 }), tx('essence', { amount: -6000 }), tx('resto', { amount: -25000 })]
  const three: Settings = {
    ...settings,
    envelopes: [...DEFAULT_SETTINGS.envelopes!, { id: 'car', name: 'Voiture' }],
    categories: [...settings.categories, { id: 'fuel', name: 'Carburant' }],
    assignments: { courses: 'daily', essence: 'fuel', resto: 'outings' },
    targetHistory: [
      {
        from: '2026-01',
        targets: {
          ...settings.targetHistory[0].targets,
          envelopes: { essential: 30000, car: 8000, pleasure: 20000 },
          parts: { ...settings.targetHistory[0].targets.parts, fuel: 'car' },
        },
      },
    ],
  }

  it('chaque catégorie de dépense va dans son enveloppe ; le budget quotidien est leur somme', () => {
    const b = computeMonth(ops, '2026-03', three, new Set())
    expect(b.envelope.parts).toMatchObject([
      { id: 'essential', actual: 12000, target: 30000 },
      { id: 'pleasure', actual: 25000, target: 20000 },
      { id: 'car', name: 'Voiture', actual: 6000, target: 8000 },
    ])
    expect(b.envelope).toMatchObject({ target: 58000, spent: 43000 })
    expect(b.cushion.target).toBe(250000 - 58000 - 20000 - 10000)
  })

})

describe('revenus prévus', () => {
  const two: Settings = {
    ...settings,
    incomes: [...DEFAULT_SETTINGS.incomes!, { id: 'caf', name: 'CAF' }],
    assignments: { alloc: 'benefits' },
    plannedLinks: { alloc: 'caf' },
    targetHistory: [{ from: '2026-01', targets: { ...settings.targetHistory[0].targets, incomes: { salary: 250000, caf: 20000 } } }],
  }

  it('chacun a sa ligne et sa cible ; la marge cible les compte tous', () => {
    const b = computeMonth([tx('alloc', { amount: 19500, kind: 'transfer' })], '2026-03', two, new Set())
    expect(b.lines.filter((l) => l.group === 'income')).toMatchObject([
      { id: 'salary', actual: 0, target: 250000 },
      { id: 'caf', name: 'CAF', actual: 19500, target: 20000 },
    ])
    expect(b.cushion.target).toBe(250000 + 20000 - 50000 - 20000 - 10000)
    expect(b.realSavings.expectedIncome).toBe(19500)
  })
})

describe('lignes propres à chaque budget', () => {
  const spring = { ...settings.targetHistory[0].targets, planned: { gym: 3000 } }
  const summer = { ...settings.targetHistory[0].targets, planned: {} }
  const split: Settings = {
    ...settings,
    planned: [{ id: 'gym', name: 'Salle de sport' }],
    rules: [...settings.rules, { id: 'gym', categoryId: 'leisure', plannedId: 'gym', contains: 'FITNESS' }],
    targetHistory: [
      { from: '2026-01', targets: spring },
      { from: '2026-06', targets: summer },
    ],
  }
  const gym = (month: string) =>
    tx(`gym-${month}`, { rawLabel: 'FITNESS', amount: -3000, date: `${month}-10`, bookedOn: `${month}-10`, budgetMonth: month })

  it('une ligne ne compte que dans les budgets qui lui donnent une cible', () => {
    const march = computeMonth([gym('2026-03')], '2026-03', split, new Set())
    expect(march.lines.find((l) => l.id === 'gym')).toMatchObject({ actual: 3000, target: 3000 })
    expect(march.envelope.spent).toBe(0)
  })

  it('ailleurs, ses opérations retombent dans leur enveloppe', () => {
    const july = computeMonth([gym('2026-07')], '2026-07', split, new Set())
    expect(july.lines.some((l) => l.id === 'gym')).toBe(false)
    expect(july.envelope.spent).toBe(3000)
    expect(july.cushion.target).toBe(computeMonth([], '2026-03', split, new Set()).cushion.target + 3000)
  })
})

describe('budgets datés', () => {
  const filled = settings.targetHistory[0].targets
  const october = { ...filled, incomes: { salary: 260000 } }
  const history: Settings['targetHistory'] = [
    DEFAULT_SETTINGS.targetHistory[0],
    { from: '2026-09', targets: filled },
    { from: '2026-10', targets: october },
  ]
  const dated: Settings = { ...settings, targetHistory: history }
  const shape = (h: Settings['targetHistory']) => budgetPeriods({ targetHistory: h }).map(({ from, to }) => ({ from, to }))

  it('se suivent sans trou ; le budget vide d’une base vierge n’en est pas un', () => {
    expect(shape(history)).toEqual([{ from: '2026-09', to: '2026-09' }, { from: '2026-10', to: undefined }])
    expect(periodAt(budgetPeriods(dated), '2027-03')?.targets).toBe(october)
    expect(periodAt(budgetPeriods(dated), '2026-08')).toBeUndefined()
    expect(budgetPeriods(DEFAULT_SETTINGS)).toEqual([])
  })

  it('avant le premier budget, aucune cible', () => {
    expect(targetsFor({ targetHistory: [{ from: '2026-09', targets: filled }] }, '2026-08')).toBe(EMPTY_TARGETS)
  })

  it('un montant modifié va au budget du mois ; sans budget, il en commence un', () => {
    expect(budgetStart(dated, '2026-12')).toBe('2026-10')
    expect(budgetStart(dated, '2026-08')).toBe('2026-08')
  })

  it('le suivi commence au premier budget', () => {
    expect(trackingStart(dated)).toBe('2026-09')
    expect(trackingStart(DEFAULT_SETTINGS)).toBeUndefined()
    expect(computeMonth(march, '2026-08', dated, new Set()).cushion.cumulative).toBeNull()
    expect(computeMonth(march, '2026-08', dated, new Set()).isTransition).toBe(true)
  })

  it('un nouveau budget reprend celui qu’il coupe, ou le suivant, et dure jusqu’au budget suivant', () => {
    const december = withNewBudget(history, '2026-12')
    expect(shape(december)).toEqual([
      { from: '2026-09', to: '2026-09' },
      { from: '2026-10', to: '2026-11' },
      { from: '2026-12', to: undefined },
    ])
    expect(december.find((h) => h.from === '2026-12')?.targets).toBe(october)
    const august = withNewBudget(history, '2026-08')
    expect(shape(august)[0]).toEqual({ from: '2026-08', to: '2026-08' })
    expect(august.find((h) => h.from === '2026-08')?.targets).toBe(filled)
    // Un mois où un budget commence déjà ne change rien.
    expect(withNewBudget(history, '2026-09')).toBe(history)
  })

  it('un nouveau budget reprend celui qu’on choisit, ou part vierge après le premier budget', () => {
    expect(withNewBudget(history, '2026-12', '2026-09').find((h) => h.from === '2026-12')?.targets).toBe(filled)
    const blank = withNewBudget(history, '2026-12', null)
    // Vierge : aucune ligne, sauf les enveloppes du budget qu'il coupe, à zéro, avec leurs catégories.
    const targets = blank.find((h) => h.from === '2026-12')?.targets
    expect(targets).toEqual({
      ...EMPTY_TARGETS,
      envelopes: Object.fromEntries(Object.keys(october.envelopes).map((id) => [id, 0])),
      parts: october.parts,
      defaultEnvelope: october.defaultEnvelope,
    })
    // Il reste un budget : ses mois n'ont plus les montants d'avant.
    expect(shape(blank).at(-1)).toEqual({ from: '2026-12', to: undefined })
    expect(periodAt(budgetPeriods({ targetHistory: blank }), '2027-01')?.targets).toBe(targets)
    // Avant le premier budget, un budget vierge n'en serait pas un.
    expect(withNewBudget(history, '2026-08', null)).toBe(history)
    expect(withNewBudget(history, '2026-12', '2025-01')).toBe(history)
  })

  it('un budget déplacé garde ses montants ; ses voisins s’ajustent', () => {
    expect(shape(withMovedBudget(history, '2026-10', '2026-12'))).toEqual([{ from: '2026-09', to: '2026-11' }, { from: '2026-12', to: undefined }])
    const earlier = withMovedBudget(history, '2026-09', '2026-06')
    expect(shape(earlier)).toEqual([{ from: '2026-06', to: '2026-09' }, { from: '2026-10', to: undefined }])
    expect(earlier.find((h) => h.from === '2026-06')?.targets).toBe(filled)
    expect(withMovedBudget(history, '2026-09', '2026-10')).toBe(history)
  })

  it('se lit par sa période, en entier ou en abrégé', () => {
    expect(formatPeriod('2026-10')).toBe('Depuis octobre 2026')
    expect(formatPeriod('2026-09', '2026-09')).toBe('Septembre 2026')
    expect(formatPeriod('2026-01', '2026-09', true)).toBe('Janv. → sept. 2026')
    expect(formatPeriod('2026-11', '2027-02')).toBe('Novembre 2026 → février 2027')
  })

  it('un budget supprimé rend ses mois au budget d’avant, ou à aucun', () => {
    expect(shape(withoutBudget(history, '2026-10'))).toEqual([{ from: '2026-09', to: undefined }])
    expect(shape(withoutBudget(history, '2026-09'))).toEqual([{ from: '2026-10', to: undefined }])
  })
})
