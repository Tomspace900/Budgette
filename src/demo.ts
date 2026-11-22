// Mode démonstration (serveur de développement uniquement, voir `isDemo`) : remplit les stores
// avec des relevés et un budget fictifs. Jamais chargé en production.
import { statementFor } from '@/domain/accounts'
import { classificationCandidates } from '@/domain/ai/classify'
import { computeBase } from '@/domain/budget'
import { BOURSO, CAISSE_EPARGNE, CAISSE_EPARGNE_FILE_NAME, FIXTURE_ACCOUNTS, LIVRET, TR } from '@/domain/fixtures'
import { withNaming } from '@/domain/labels'
import { monthsOf } from '@/domain/months'
import { parseBankCsv } from '@/domain/parsers'
import { reconcile } from '@/domain/reconcile'
import { withSalaries } from '@/domain/salary'
import { DEFAULT_SETTINGS, EMPTY_TARGETS, type Settings } from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { useAi } from '@/store/ai'
import { type AccountStat, type MonthSummary, useLedger } from '@/store/ledger'
import { ensureAccountRules, receiveRemoteSettings, useSettings } from '@/store/settings'

const DEMO_OWNER_NAMES = ['Camille Dupont']

function computeDemoSummaries(
  transactions: Transaction[],
  settings: Settings,
  exceptionalIds: string[],
): { monthSummaries: MonthSummary[]; accountStats: Record<string, AccountStat> } {
  const excSet = new Set(exceptionalIds)
  const monthSummaries: MonthSummary[] = monthsOf(transactions).map((month) => {
    const inMonth = transactions.filter((t) => t.budgetMonth === month)
    const base = computeBase(transactions, month, settings, excSet)
    const expenses = base.lines.filter((l) => l.group === 'expense')
    const categorySpent: Record<string, number> = {}
    for (const c of base.categories) {
      const value = c.actual - (c.exceptional ?? 0)
      if (value !== 0) categorySpent[c.id] = value
    }
    return {
      month,
      txCount: inMonth.length,
      unclassifiedCount: classificationCandidates(inMonth, month, settings).length,
      cushionLeft: base.cushion.left,
      spent: expenses.reduce((s, l) => s + l.actual, 0),
      budget: expenses.reduce((s, l) => s + l.target, 0),
      expectedIncome: base.realSavings.expectedIncome,
      otherIncomeTotal: base.realSavings.otherIncome.total,
      realSavingsNet: base.realSavings.net,
      exceptionalTotal: base.exceptional.total,
      categorySpent,
      saveback: base.saveback,
    }
  })

  const accountStats: Record<string, AccountStat> = {}
  for (const t of transactions) {
    const cur = accountStats[t.account]
    if (!cur) accountStats[t.account] = { minDate: t.date, maxDate: t.date }
    else {
      if (t.date < cur.minDate) cur.minDate = t.date
      if (t.date > cur.maxDate) cur.maxDate = t.date
    }
  }
  return { monthSummaries, accountStats }
}

export function loadDemo(): void {
  // Comme des imports, un relevé par compte déclaré : le relevé Trade Republic sert ses deux comptes.
  const accounts = FIXTURE_ACCOUNTS
  const files = (
    [
      [BOURSO, 'boursobank:00012345678'],
      [LIVRET, 'boursobank:00087654321'],
      [TR, 'tr'],
      [TR, 'pea'],
      [CAISSE_EPARGNE, 'caisseepargne:00011122233'],
    ] as const
  ).map(([csv, id]) => {
    const account = accounts.find((a) => a.id === id)!
    return { account, ...statementFor(parseBankCsv(csv, CAISSE_EPARGNE_FILE_NAME), account).file }
  })
  const { assignments: _assignments, plannedLinks: _plannedLinks, smoothing: _smoothing, ...defaults } = DEFAULT_SETTINGS
  receiveRemoteSettings({
    ...defaults,
    accounts,
    ownerNames: DEMO_OWNER_NAMES,
    livretFloor: 300_000,
    planned: [
      { id: 'rent', name: 'Loyer' },
      { id: 'telecom', name: 'Box et mobile' },
      { id: 'gas', name: 'Énergie' },
    ],
    rules: [
      { id: 'demo-rent', categoryId: 'housing', plannedId: 'rent', contains: 'MARTIN IMMOBILIER' },
      { id: 'demo-orange', categoryId: 'subscriptions', plannedId: 'telecom', contains: 'ORANGE' },
      { id: 'demo-edf', categoryId: 'housing', plannedId: 'gas', contains: 'EDF' },
      { id: 'demo-salary', categoryId: 'salary', plannedId: 'salary', contains: 'ACME' },
    ],
    targetHistory: [
      {
        from: '2026-01',
        targets: {
          ...EMPTY_TARGETS,
          incomes: { salary: 250_000 },
          envelopes: { essential: 25_000, pleasure: 15_000 },
          goals: { dca: 30_000, livret: 25_000 },
          planned: { rent: 80_000, telecom: 3_000, gas: 6_000 },
          parts: DEFAULT_SETTINGS.targetHistory[0].targets.parts,
          defaultEnvelope: 'pleasure',
        },
      },
    ],
  })
  const statements = reconcile(files.flatMap((f) => f.transactions), DEMO_OWNER_NAMES, accounts)
  ensureAccountRules()
  const initialTxs = withSalaries(statements, useSettings.getState())
  const initialMeta = computeDemoSummaries(initialTxs, useSettings.getState(), [])
  useLedger.setState({
    loaded: true,
    transactions: initialTxs,
    balanceSnapshots: files.flatMap((f) =>
      (f.balanceSnapshots ?? []).map((s) => ({ ...s, source: 'csv' as const })),
    ),
    ...initialMeta,
    imports: files.map((f, i) => ({
      id: `demo-${i}`,
      fileName: `${f.bank}-fictif.csv`,
      importedAt: '2026-03-08T10:00:00.000Z',
      bank: f.bank,
      accounts: [f.account.id],
      from: f.from,
      to: f.to,
      added: f.transactions.length,
      duplicates: 0,
      balanceCheck: f.balanceCheck,
    })),
    closingBalances: Object.fromEntries(
      files.flatMap((f) => Object.entries(f.closingBalances).map(([account, amount]) => [account, { amount, asOf: f.to }])),
    ),
  })
  // Comme `ConvexSync` : un classement ou réglage modifié met à jour les mois et résumés.
  useSettings.subscribe((settings, previous) => {
    if (
      settings.assignments === previous.assignments &&
      settings.plannedLinks === previous.plannedLinks &&
      settings.smoothing === previous.smoothing &&
      settings.rules === previous.rules &&
      settings.categories === previous.categories &&
      settings.targetHistory === previous.targetHistory
    ) {
      return
    }
    const ledger = useLedger.getState()
    const naming = new Map(
      ledger.transactions.flatMap((t) =>
        t.customLabel || t.description ? [[t.id, { label: t.customLabel, description: t.description }] as const] : [],
      ),
    )
    const nextTxs = withNaming(withSalaries(statements, settings), naming)
    useLedger.setState({
      transactions: nextTxs,
      ...computeDemoSummaries(nextTxs, settings, ledger.exceptionalIds),
    })
  })
  useLedger.subscribe((state, previous) => {
    if (state.exceptionalIds === previous.exceptionalIds) return
    useLedger.setState(computeDemoSummaries(state.transactions, useSettings.getState(), state.exceptionalIds))
  })
  // Accès aux stores depuis la console, pour simuler par exemple une réponse de Gemini.
  Object.assign(window, { budgetteDemo: { useAi, useLedger, useSettings } })
}
