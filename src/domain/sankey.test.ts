import { describe, expect, it } from 'vitest'
import { computeMonth } from './budget'
import { buildMonthSankey, type SankeyGraph } from './sankey'
import { DEFAULT_SETTINGS, EMPTY_TARGETS, type Settings } from './settings'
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

function assertInvariant(graph: SankeyGraph | null): asserts graph is SankeyGraph {
  expect(graph).not.toBeNull()
  const g = graph!
  expect(g.total).toBeGreaterThan(0)
  expect(g.inputs.length).toBeGreaterThan(0)
  expect(g.outputs.length).toBeGreaterThan(0)
  for (const n of [...g.inputs, ...g.outputs]) {
    expect(n.amount).toBeGreaterThan(0)
  }
  const sumIn = g.inputs.reduce((s, n) => s + n.amount, 0)
  const sumOut = g.outputs.reduce((s, n) => s + n.amount, 0)
  expect(sumIn).toBe(g.total)
  expect(sumOut).toBe(g.total)
}

const baseSettings: Settings = {
  ...DEFAULT_SETTINGS,
  planned: [
    { id: 'rent', name: 'Loyer', period: 'monthly' },
    { id: 'elec', name: 'Électricité', period: 'monthly' },
    { id: 'insurance', name: 'Assurance', period: 'yearly' },
  ],
  assignments: {
    loyer: 'housing',
    edf: 'housing',
    courses: 'daily',
    resto: 'outings',
    mamie: 'giftsIn',
    canape: 'shopping',
  },
  plannedLinks: {
    loyer: 'rent',
    edf: 'elec',
  },
  rules: [{ id: 'paie', categoryId: 'salary', plannedId: 'salary', contains: 'paie' }],
  targetHistory: [
    {
      from: '2026-01',
      targets: {
        ...EMPTY_TARGETS,
        incomes: { salary: 250000 },
        envelopes: { essential: 40000, pleasure: 30000 },
        goals: { dca: 20000, livret: 10000 },
        planned: { rent: 80000, elec: 8000, insurance: 24000 },
        parts: DEFAULT_SETTINGS.targetHistory[0].targets.parts,
        defaultEnvelope: 'pleasure',
      },
    },
  ],
}

describe('buildMonthSankey', () => {
  it('retourne null sur un mois sans flux', () => {
    const b = computeMonth([], '2026-03', baseSettings, new Set())
    expect(buildMonthSankey(b, baseSettings, 'posts')).toBeNull()
    expect(buildMonthSankey(b, baseSettings, 'categories')).toBeNull()
  })

  it('conserve exactement les flux sur un mois normal (postes et catégories) sans double compter les exceptionnelles', () => {
    const txs = [
      tx('paie', { isSalary: true, kind: 'transfer', amount: 260000 }),
      tx('mamie', { kind: 'transfer', amount: 15000 }),
      tx('loyer', { kind: 'directDebit', amount: -80000 }),
      tx('edf', { kind: 'directDebit', amount: -7500 }),
      tx('courses', { amount: -22000 }),
      tx('resto', { amount: -9000 }),
      tx('canape', { amount: -45000 }),
    ]
    const b = computeMonth(txs, '2026-03', baseSettings, new Set(['canape']))

    // Mode postes
    const posts = buildMonthSankey(b, baseSettings, 'posts')
    assertInvariant(posts)
    expect(posts.total).toBe(275000)
    expect(posts.inputs.map((n) => [n.label, n.amount])).toEqual([
      ['Salaire', 260000],
      ['Autres revenus', 15000],
    ])
    // 2 dépenses prévues actives (≤ 3) → détaillées par nom
    expect(posts.outputs.map((n) => [n.label, n.amount])).toEqual([
      ['Loyer', 80000],
      ['Électricité', 7500],
      ['Essentiel', 22000],
      ['Plaisir', 9000],
      ['Exceptionnelles', 45000],
      ['Épargne réelle', 111500],
    ])
    expect(posts.outputs.find((n) => n.id === 'out:exceptional')?.color).toBe('var(--warn)')
    expect(posts.outputs.find((n) => n.id === 'out:real-savings')?.color).toBe('var(--gain)')
    expect(posts.outputs.find((n) => n.id === 'out:real-savings')?.transactions).toEqual([])
    expect(posts.outputs.find((n) => n.id === 'out:planned:rent')?.transactions.map((t) => t.id)).toEqual(['loyer'])

    // Mode catégories : l'exceptionnelle (canape -> shopping) est dans sa catégorie et jamais doublée
    const cats = buildMonthSankey(b, baseSettings, 'categories')
    assertInvariant(cats)
    expect(cats.total).toBe(275000)
    expect(cats.outputs.find((n) => n.id === 'out:exceptional')).toBeUndefined()
    expect(cats.outputs.map((n) => [n.label, n.amount])).toEqual([
      ['Logement', 87500],
      ['Shopping', 45000],
      ['Courses et quotidien', 22000],
      ['Restos et sorties', 9000],
      ['Épargne réelle', 111500],
    ])
    // Chaque catégorie utilise un token CSS `--cat-*`, son `categoryId` et son icône Lucide
    const shopping = cats.outputs.find((n) => n.id === 'out:cat:shopping')
    expect(shopping?.color).toMatch(/^var\(--cat-/)
    expect(shopping?.categoryId).toBe('shopping')
    expect(shopping?.icon).toBe('ShoppingBag')
    expect(cats.outputs.find((n) => n.id === 'out:cat:housing')?.icon).toBe('Home')
    expect(cats.outputs.find((n) => n.id === 'out:real-savings')?.icon).toBe('PiggyBank')
    expect(cats.inputs.find((n) => n.id === 'in:salary')?.icon).toBe('Banknote')
  })

  it('regroupe les dépenses prévues quand il y en a plus de 3 actives', () => {
    const manyPlanned: Settings = {
      ...baseSettings,
      planned: [
        { id: 'p1', name: 'Loyer', period: 'monthly' },
        { id: 'p2', name: 'Électricité', period: 'monthly' },
        { id: 'p3', name: 'Internet', period: 'monthly' },
        { id: 'p4', name: 'Mobile', period: 'monthly' },
      ],
      assignments: { t1: 'housing', t2: 'housing', t3: 'subscriptions', t4: 'subscriptions' },
      plannedLinks: { t1: 'p1', t2: 'p2', t3: 'p3', t4: 'p4' },
      targetHistory: [
        {
          from: '2026-01',
          targets: {
            ...baseSettings.targetHistory[0].targets,
            planned: { p1: 80000, p2: 8000, p3: 4000, p4: 2000 },
          },
        },
      ],
    }
    const txs = [
      tx('paie', { isSalary: true, kind: 'transfer', amount: 200000 }),
      tx('t1', { amount: -80000 }),
      tx('t2', { amount: -8000 }),
      tx('t3', { amount: -4000 }),
      tx('t4', { amount: -2000 }),
    ]
    const b = computeMonth(txs, '2026-03', manyPlanned, new Set())
    const posts = buildMonthSankey(b, manyPlanned, 'posts')
    assertInvariant(posts)
    const plannedNode = posts.outputs.find((n) => n.id === 'out:planned')
    expect(plannedNode).toBeDefined()
    expect(plannedNode!.label).toBe('Dépenses prévues')
    expect(plannedNode!.amount).toBe(94000)
    expect(plannedNode!.transactions).toHaveLength(4)
  })

  it('gère un mois en déficit avec le nœud Déficit en entrée', () => {
    const txs = [
      tx('paie', { isSalary: true, kind: 'transfer', amount: 100000 }),
      tx('loyer', { amount: -80000 }),
      tx('canape', { amount: -60000 }),
    ]
    const b = computeMonth(txs, '2026-03', baseSettings, new Set(['canape']))
    expect(b.realSavings.net).toBe(-40000)

    for (const mode of ['posts', 'categories'] as const) {
      const g = buildMonthSankey(b, baseSettings, mode)
      assertInvariant(g)
      expect(g.total).toBe(140000)
      const deficit = g.inputs.find((n) => n.id === 'in:deficit')
      expect(deficit).toBeDefined()
      expect(deficit!.label).toBe('Déficit')
      expect(deficit!.amount).toBe(40000)
      expect(deficit!.color).toBe('var(--loss)')
      expect(deficit!.transactions).toEqual([])
      expect(g.outputs.find((n) => n.id === 'out:real-savings')).toBeUndefined()
    }
  })

  it('gère les remboursements nets (enveloppe ou catégorie au solde négatif) en maintenant l’invariant', () => {
    const txs = [
      tx('paie', { isSalary: true, kind: 'transfer', amount: 200000 }),
      tx('courses', { amount: -30000 }),
      // Remboursement supérieur aux dépenses dans la catégorie Sorties (enveloppe Plaisir)
      tx('resto', { amount: -2000 }),
      tx('remb-resto', { kind: 'transfer', amount: 7000 }),
    ]
    const s: Settings = {
      ...baseSettings,
      assignments: { ...baseSettings.assignments, 'remb-resto': 'outings' },
    }
    const b = computeMonth(txs, '2026-03', s, new Set())

    for (const mode of ['posts', 'categories'] as const) {
      const g = buildMonthSankey(b, s, mode)
      assertInvariant(g)
      expect(g.total).toBe(205000)
      const refunds = g.inputs.find((n) => n.id === 'in:refunds')
      expect(refunds).toBeDefined()
      expect(refunds!.amount).toBe(5000)
      expect(refunds!.transactions.map((t) => t.id).sort()).toEqual(['remb-resto', 'resto'])
      expect(g.outputs.find((n) => n.id === 'out:real-savings')?.amount).toBe(175000)
    }
  })

  it('intègre correctement les dépenses lissées et annuelles pour leur part du mois', () => {
    const txs = [
      tx('paie', { isSalary: true, kind: 'transfer', amount: 200000 }),
      // Dépense annuelle payée en janvier (240 € -> 20 €/mois en mars)
      tx('assur', { budgetMonth: '2026-01', date: '2026-01-15', bookedOn: '2026-01-15', amount: -24000 }),
      // Dépense lissée manuellement sur 4 mois depuis février (400 € -> 100 €/mois en mars)
      tx('velo', { budgetMonth: '2026-02', date: '2026-02-10', bookedOn: '2026-02-10', amount: -40000 }),
    ]
    const s: Settings = {
      ...baseSettings,
      assignments: { assur: 'housing', velo: 'leisure' },
      plannedLinks: { assur: 'insurance' },
      smoothing: { velo: 4 },
    }
    const b = computeMonth(txs, '2026-03', s, new Set())

    const posts = buildMonthSankey(b, s, 'posts')
    assertInvariant(posts)
    expect(posts.total).toBe(200000)
    expect(posts.outputs.find((n) => n.id === 'out:planned:insurance')?.amount).toBe(2000)
    expect(posts.outputs.find((n) => n.id === 'out:env:pleasure')?.amount).toBe(10000)
    expect(posts.outputs.find((n) => n.id === 'out:real-savings')?.amount).toBe(188000)

    const cats = buildMonthSankey(b, s, 'categories')
    assertInvariant(cats)
    expect(cats.total).toBe(200000)
    expect(cats.outputs.find((n) => n.id === 'out:cat:housing')?.amount).toBe(2000)
    expect(cats.outputs.find((n) => n.id === 'out:cat:leisure')?.amount).toBe(10000)
  })

  it('regroupe au-delà de 6 catégories sous « Autres catégories » en mode catégories', () => {
    const txs = [
      tx('paie', { isSalary: true, kind: 'transfer', amount: 300000 }),
      tx('c1', { amount: -80000 }),
      tx('c2', { amount: -40000 }),
      tx('c3', { amount: -30000 }),
      tx('c4', { amount: -20000 }),
      tx('c5', { amount: -15000 }),
      tx('c6', { amount: -10000 }),
      tx('c7', { amount: -5000 }),
      tx('c8', { amount: -3000 }),
    ]
    const s: Settings = {
      ...baseSettings,
      assignments: {
        c1: 'housing',
        c2: 'daily',
        c3: 'outings',
        c4: 'leisure',
        c5: 'transport',
        c6: 'shopping',
        c7: 'health',
        c8: 'subscriptions',
      },
    }
    const b = computeMonth(txs, '2026-03', s, new Set())
    const cats = buildMonthSankey(b, s, 'categories')
    assertInvariant(cats)
    const catNodes = cats.outputs.filter((n) => n.id.startsWith('out:cat:') && n.id !== 'out:cat:other')
    expect(catNodes).toHaveLength(6)
    const other = cats.outputs.find((n) => n.id === 'out:cat:other')
    expect(other).toBeDefined()
    expect(other!.label).toBe('Autres catégories')
    expect(other!.amount).toBe(8000)
    expect(other!.transactions.map((t) => t.id).sort()).toEqual(['c7', 'c8'])
    expect(other!.color).toBe('var(--cat-gray)')
    expect(other!.icon).toBe('Tag')
    expect(other!.categoryId).toBeUndefined()
  })

  it('gère un remboursement net sur une dépense prévue en mode postes', () => {
    const txs = [
      tx('paie', { isSalary: true, kind: 'transfer', amount: 200000 }),
      tx('loyer', { amount: -80000 }),
      // Régularisation EDF positive sur la ligne prévue Électricité
      tx('edf', { kind: 'transfer', amount: 12000 }),
    ]
    const b = computeMonth(txs, '2026-03', baseSettings, new Set())
    const posts = buildMonthSankey(b, baseSettings, 'posts')
    assertInvariant(posts)
    expect(posts.total).toBe(212000)
    const refunds = posts.inputs.find((n) => n.id === 'in:refunds')
    expect(refunds?.amount).toBe(12000)
    expect(refunds?.transactions.map((t) => t.id)).toEqual(['edf'])
    expect(posts.outputs.find((n) => n.id === 'out:planned:rent')?.amount).toBe(80000)
    expect(posts.outputs.find((n) => n.id === 'out:real-savings')?.amount).toBe(132000)
  })

  it('conserve les flux même sur un mois sans enveloppes configurées', () => {
    const noEnvelopes: Settings = {
      ...DEFAULT_SETTINGS,
      assignments: { courses: 'daily' },
      rules: [{ id: 'paie', categoryId: 'salary', plannedId: 'salary', contains: 'paie' }],
      targetHistory: [],
    }
    const txs = [
      tx('paie', { isSalary: true, kind: 'transfer', amount: 150000 }),
      tx('courses', { amount: -25000 }),
    ]
    const b = computeMonth(txs, '2026-03', noEnvelopes, new Set())
    for (const mode of ['posts', 'categories'] as const) {
      const g = buildMonthSankey(b, noEnvelopes, mode)
      assertInvariant(g)
      expect(g.total).toBe(150000)
    }
  })
})
