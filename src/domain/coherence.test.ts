import { describe, expect, it } from 'vitest'
import type { Account } from './accounts'
import { computeCoherence, isClosedSnapshot } from './coherence'
import { BOURSO, FIXTURE_ACCOUNTS, LIVRET, TR } from './fixtures'
import { parseBankCsv } from './parsers'
import { reconcile } from './reconcile'
import { DEFAULT_SETTINGS, EMPTY_TARGETS, type Settings, withAccountRules } from './settings'
import type { BalanceSnapshot, Transaction } from './types'

const BOURSO_ACC: Account = {
  id: 'bourso',
  bank: 'boursobank',
  type: 'current',
  name: 'Perso',
  number: '00012345678',
}
const LIVRET_ACC: Account = {
  id: 'livret',
  bank: 'boursobank',
  type: 'savings',
  name: 'Livret A',
  number: '00087654321',
}
const PEA_ACC: Account = {
  id: 'pea',
  bank: 'traderepublic',
  type: 'investment',
  name: 'PEA',
}
const TR_ACC: Account = {
  id: 'tr',
  bank: 'traderepublic',
  type: 'current',
  name: 'Trade Republic',
}

function makeSettings(accounts: Account[], overrides: Partial<Settings> = {}): Settings {
  const base: Settings = {
    ...DEFAULT_SETTINGS,
    accounts,
    targetHistory: [
      {
        from: '2026-01',
        targets: {
          ...EMPTY_TARGETS,
          incomes: { salary: 250_000 },
          envelopes: { essential: 50_000, pleasure: 20_000 },
          goals: { dca: 30_000, livret: 25_000 },
          planned: {},
          parts: DEFAULT_SETTINGS.targetHistory[0].targets.parts,
          defaultEnvelope: 'pleasure',
        },
      },
    ],
    ...overrides,
  }
  return { ...base, ...withAccountRules(base) }
}

function tx(id: string, over: Partial<Transaction> = {}): Transaction {
  const bookedOn = over.bookedOn ?? '2026-03-10'
  const date = over.date ?? bookedOn
  return {
    id,
    account: 'bourso',
    bookedOn,
    date,
    budgetMonth: over.budgetMonth ?? date.slice(0, 7),
    amount: -1000,
    kind: 'card',
    flow: 'external',
    label: id,
    rawLabel: id,
    isSalary: false,
    ...over,
  }
}

describe('isClosedSnapshot', () => {
  it('distingue les snapshots clôturés des soldes intrajournaliers', () => {
    expect(isClosedSnapshot({ account: 'a', asOf: '2026-03-10', amount: 100, source: 'csv' }, '2026-03-10')).toBe(true)
    expect(
      isClosedSnapshot({ account: 'a', asOf: '2026-03-10', amount: 100, source: 'bank', balanceType: 'CLBD' }, '2026-03-10'),
    ).toBe(true)
    expect(
      isClosedSnapshot({ account: 'a', asOf: '2026-03-09', amount: 100, source: 'bank', balanceType: 'ITBD' }, '2026-03-10'),
    ).toBe(true)
    expect(
      isClosedSnapshot({ account: 'a', asOf: '2026-03-10', amount: 100, source: 'bank', balanceType: 'ITBD' }, '2026-03-10'),
    ).toBe(false)
  })
})

describe('Niveau 1 — intégrité compte par compte', () => {
  it('valide les snapshots extraits du CSV BoursoBank sans écart', () => {
    const parsed = parseBankCsv(BOURSO)
    expect(parsed.balanceSnapshots).toEqual([
      { account: 'boursobank:00012345678', asOf: '2026-02-27', amount: 290_000 },
      { account: 'boursobank:00012345678', asOf: '2026-03-05', amount: 149_040 },
    ])
    const acc = FIXTURE_ACCOUNTS[0]
    const report = computeCoherence({
      transactions: parsed.transactions,
      accounts: [acc],
      snapshots: (parsed.balanceSnapshots ?? []).map((s) => ({ ...s, source: 'csv' })),
      imports: [{ accounts: [acc.id], balanceCheck: parsed.balanceCheck }],
      settings: makeSettings([acc]),
      exceptionalIds: new Set(),
      today: '2026-03-10',
    })
    expect(report.hasIssues).toBe(false)
    expect(report.accounts[0]).toMatchObject({
      account: acc.id,
      status: 'ok',
      from: '2026-02-27',
      to: '2026-03-05',
      checkedIntervals: 1,
      totalDiscrepancy: 0,
      gaps: [],
    })
  })

  it('détecte une opération manquante ou un doublon entre deux snapshots', () => {
    const snapshots: BalanceSnapshot[] = [
      { account: 'bourso', asOf: '2026-02-28', amount: 100_000, source: 'csv' },
      { account: 'bourso', asOf: '2026-03-31', amount: 85_000, source: 'bank', balanceType: 'CLBD' },
    ]
    // Somme réelle : -10 000 alors que B1 - B0 = -15 000 → écart de -5 000 (opération manquante).
    const report = computeCoherence({
      transactions: [tx('t1', { bookedOn: '2026-03-05', amount: -10_000 })],
      accounts: [BOURSO_ACC],
      snapshots,
      imports: [],
      settings: makeSettings([BOURSO_ACC]),
      exceptionalIds: new Set(),
      today: '2026-03-31',
    })
    expect(report.hasIssues).toBe(true)
    expect(report.issueCount).toBe(1)
    expect(report.accounts[0]).toMatchObject({
      status: 'mismatch',
      totalDiscrepancy: -5_000,
      gaps: [{ from: '2026-02-28', to: '2026-03-31', expectedDelta: -15_000, actualDelta: -10_000, discrepancy: -5_000 }],
    })
  })

  it('ignore un snapshot bancaire intrajournalier non clôturé', () => {
    const snapshots: BalanceSnapshot[] = [
      { account: 'bourso', asOf: '2026-02-28', amount: 100_000, source: 'csv' },
      { account: 'bourso', asOf: '2026-03-10', amount: 90_000, source: 'bank', balanceType: 'ITBD' },
    ]
    const report = computeCoherence({
      transactions: [],
      accounts: [BOURSO_ACC],
      snapshots,
      imports: [],
      settings: makeSettings([BOURSO_ACC]),
      exceptionalIds: new Set(),
      today: '2026-03-10',
    })
    expect(report.hasIssues).toBe(false)
    expect(report.accounts[0].status).toBe('unverified')
    expect(report.accounts[0].snapshotCount).toBe(1)
  })

  it('signale un balanceCheck.mismatches issu d’un import CSV', () => {
    const report = computeCoherence({
      transactions: [],
      accounts: [BOURSO_ACC],
      snapshots: [],
      imports: [{ accounts: ['bourso'], balanceCheck: { checkedDays: 5, mismatches: ['2026-03-04'] } }],
      settings: makeSettings([BOURSO_ACC]),
      exceptionalIds: new Set(),
      today: '2026-03-10',
    })
    expect(report.hasIssues).toBe(true)
    expect(report.accounts[0]).toMatchObject({ status: 'mismatch', importMismatches: ['2026-03-04'] })
  })
})

describe('Niveau 2 — virements internes orphelins', () => {
  it('ne signale ni les paires réconciliées ni les paires internes Trade Republic', () => {
    const bourso = parseBankCsv(BOURSO).transactions
    const livret = parseBankCsv(LIVRET).transactions
    const tr = parseBankCsv(TR).transactions
    const all = reconcile([...bourso, ...livret, ...tr], ['Camille Dupont'], FIXTURE_ACCOUNTS)

    const report = computeCoherence({
      transactions: all,
      accounts: FIXTURE_ACCOUNTS,
      snapshots: [],
      imports: [],
      settings: makeSettings(FIXTURE_ACCOUNTS),
      exceptionalIds: new Set(),
      today: '2026-03-10',
    })
    expect(report.orphans).toEqual([])
    expect(report.hasIssues).toBe(false)
  })

  it('distingue un orphelin réel d’un relevé en retard sur un autre compte', () => {
    const orphanEarly = tx('o1', {
      account: 'bourso',
      date: '2026-03-05',
      bookedOn: '2026-03-05',
      kind: 'transfer',
      flow: 'internal',
      amount: -20_000,
      label: 'VIR CAMILLE',
      customLabel: 'Virement vers Livret',
    })
    const orphanLate = tx('o2', {
      account: 'bourso',
      date: '2026-03-12',
      bookedOn: '2026-03-12',
      kind: 'transfer',
      flow: 'internal',
      amount: -10_000,
      label: 'VIR CAMILLE',
    })
    const livretTx = tx('l1', {
      account: 'livret',
      date: '2026-03-08',
      bookedOn: '2026-03-08',
      kind: 'transfer',
      flow: 'external',
      amount: 5_000,
    })

    const report = computeCoherence({
      transactions: [orphanEarly, orphanLate, livretTx],
      accounts: [BOURSO_ACC, LIVRET_ACC],
      snapshots: [],
      imports: [],
      settings: makeSettings([BOURSO_ACC, LIVRET_ACC]),
      exceptionalIds: new Set(),
      today: '2026-03-15',
    })

    expect(report.orphans).toEqual([
      {
        txId: 'o2',
        account: 'bourso',
        date: '2026-03-12',
        amount: -10_000,
        label: 'VIR CAMILLE',
        staleOtherAccount: true,
      },
      {
        txId: 'o1',
        account: 'bourso',
        date: '2026-03-05',
        amount: -20_000,
        label: 'Virement vers Livret',
        staleOtherAccount: false,
      },
    ])
    expect(report.hasIssues).toBe(true)
    expect(report.issueCount).toBe(1)

    // Si seul l'orphelin expliqué par un compte en retard existe, aucune alerte réelle.
    const onlyStale = computeCoherence({
      transactions: [orphanLate, livretTx],
      accounts: [BOURSO_ACC, LIVRET_ACC],
      snapshots: [],
      imports: [],
      settings: makeSettings([BOURSO_ACC, LIVRET_ACC]),
      exceptionalIds: new Set(),
      today: '2026-03-15',
    })
    expect(onlyStale.orphans).toHaveLength(1)
    expect(onlyStale.orphans[0].staleOtherAccount).toBe(true)
    expect(onlyStale.hasIssues).toBe(false)
  })
})

describe('Niveau 3 — pont comptable Variation des soldes ↔ Épargne réelle', () => {
  it('vérifie l’identité exacte avec épargne, placement, lissage, exceptionnelle et cut-off', () => {
    const accounts = [BOURSO_ACC, LIVRET_ACC, PEA_ACC]
    const settings = makeSettings(accounts, {
      rules: [{ id: 'r-sal', categoryId: 'salary', plannedId: 'salary', contains: 'ACME' }],
      smoothing: { 'smooth-1': 12 },
    })

    const transactions: Transaction[] = [
      // Salaire reçu le 27 février -> budgetMonth = 2026-03 (hors fenêtre bookedOn (2026-02-28, 2026-03-31] → cut-off +250 000)
      tx('sal', {
        account: 'bourso',
        bookedOn: '2026-02-27',
        date: '2026-02-27',
        budgetMonth: '2026-03',
        amount: 250_000,
        kind: 'transfer',
        label: 'ACME',
        rawLabel: 'VIR ACME',
        isSalary: true,
      }),
      // Achat carte du 28 février comptabilisé le 2 mars -> dans fenêtre bookedOn mais budgetMonth = 2026-02 (cut-off +2 500)
      tx('card-feb', {
        account: 'bourso',
        bookedOn: '2026-03-02',
        date: '2026-02-28',
        budgetMonth: '2026-02',
        amount: -2_500,
      }),
      // Dépense normale de mars
      tx('groceries', { account: 'bourso', bookedOn: '2026-03-05', amount: -40_000 }),
      // Dépense lissée sur 12 mois : -120 000 en cash, -10 000 en épargne réelle de mars → smoothingDelta = +110 000
      tx('smooth-1', { account: 'bourso', bookedOn: '2026-03-10', amount: -120_000 }),
      // Dépense exceptionnelle : -15 000 en cash et -15 000 en épargne réelle → smoothingDelta inchangé
      tx('exc-1', { account: 'bourso', bookedOn: '2026-03-12', amount: -15_000 }),
      // Virement interne vers Livret A : neutre sur cashDelta (-30 000 + 30 000 = 0)
      tx('to-livret-out', {
        account: 'bourso',
        bookedOn: '2026-03-15',
        kind: 'transfer',
        flow: 'internal',
        pairedWith: 'to-livret-in',
        amount: -30_000,
      }),
      tx('to-livret-in', {
        account: 'livret',
        bookedOn: '2026-03-15',
        kind: 'transfer',
        flow: 'external',
        pairedWith: 'to-livret-out',
        amount: 30_000,
      }),
      // Versement vers PEA et achat ETF avec frais (-50 000 sort du cash, +50 000 en netInvestment)
      tx('to-pea-out', {
        account: 'bourso',
        bookedOn: '2026-03-20',
        kind: 'transfer',
        flow: 'internal',
        pairedWith: 'to-pea-in',
        amount: -50_000,
      }),
      tx('to-pea-in', {
        account: 'pea',
        bookedOn: '2026-03-20',
        kind: 'transfer',
        flow: 'internal',
        pairedWith: 'to-pea-out',
        amount: 50_000,
      }),
      tx('pea-buy', {
        account: 'pea',
        bookedOn: '2026-03-20',
        kind: 'trade',
        flow: 'external',
        amount: -49_900,
        fee: -100,
      }),
    ]

    // Soldes exacts au 28/02 et 31/03 :
    // bourso : 300 000 -> 300 000 - 2 500 - 40 000 - 120 000 - 15 000 - 30 000 - 50 000 = 42 500
    // livret : 500 000 -> 500 000 + 30 000 = 530 000
    const snapshots: BalanceSnapshot[] = [
      { account: 'bourso', asOf: '2026-02-28', amount: 300_000, source: 'csv' },
      { account: 'bourso', asOf: '2026-03-31', amount: 42_500, source: 'csv' },
      { account: 'livret', asOf: '2026-02-28', amount: 500_000, source: 'csv' },
      { account: 'livret', asOf: '2026-03-31', amount: 530_000, source: 'csv' },
    ]

    const report = computeCoherence({
      transactions,
      accounts,
      snapshots,
      imports: [],
      settings,
      exceptionalIds: new Set(['exc-1']),
      today: '2026-04-02',
    })

    expect(report.hasIssues).toBe(false)
    expect(report.bridge).toEqual({
      from: '2026-02-28',
      to: '2026-03-31',
      months: ['2026-03'],
      cashDelta: -227_500,
      netInvestment: 50_000,
      cutoffDelta: 252_500,
      smoothingDelta: 110_000,
      residual: 0,
      // 250 000 - 40 000 - 10 000 (part 1/12) - 15 000 (exceptionnelle) = 185 000
      realSavings: 185_000,
    })
  })

  it('reflète un écart de Niveau 1 dans le résiduel du pont', () => {
    const accounts = [BOURSO_ACC]
    const report = computeCoherence({
      transactions: [tx('t1', { bookedOn: '2026-03-05', amount: -10_000 })],
      accounts,
      snapshots: [
        { account: 'bourso', asOf: '2026-02-28', amount: 100_000, source: 'csv' },
        // Solde de fin inférieur de 4 000 € à ce que disent les opérations.
        { account: 'bourso', asOf: '2026-03-31', amount: 86_000, source: 'csv' },
      ],
      imports: [],
      settings: makeSettings(accounts),
      exceptionalIds: new Set(),
      today: '2026-04-01',
    })
    expect(report.bridge).not.toBeNull()
    expect(report.bridge!.residual).toBe(4_000)
  })

  it('n’établit pas de pont si un compte courant ou livret actif n’a pas 2 snapshots clôturés', () => {
    const accounts = [BOURSO_ACC, TR_ACC]
    const report = computeCoherence({
      transactions: [
        tx('t1', { account: 'bourso', bookedOn: '2026-03-05', amount: -10_000 }),
        tx('t2', { account: 'tr', bookedOn: '2026-03-06', amount: -5_000 }),
      ],
      accounts,
      snapshots: [
        { account: 'bourso', asOf: '2026-02-28', amount: 100_000, source: 'csv' },
        { account: 'bourso', asOf: '2026-03-31', amount: 90_000, source: 'csv' },
      ],
      imports: [],
      settings: makeSettings(accounts),
      exceptionalIds: new Set(),
      today: '2026-04-01',
    })
    expect(report.bridge).toBeNull()
    expect(report.hasIssues).toBe(false)
  })
})
