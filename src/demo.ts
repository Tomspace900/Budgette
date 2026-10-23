// Mode démonstration (serveur de développement uniquement, voir `isDemo`) : remplit les stores
// avec des relevés et un budget fictifs. Jamais chargé en production.
import { statementFor } from '@/domain/accounts'
import { BOURSO, CAISSE_EPARGNE, CAISSE_EPARGNE_FILE_NAME, FIXTURE_ACCOUNTS, LIVRET, TR } from '@/domain/fixtures'
import { withNaming } from '@/domain/labels'
import { parseBankCsv } from '@/domain/parsers'
import { reconcile } from '@/domain/reconcile'
import { withSalaries } from '@/domain/salary'
import { DEFAULT_SETTINGS, EMPTY_TARGETS } from '@/domain/settings'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { ensureAccountRules, receiveRemoteSettings, useSettings } from '@/store/settings'

const DEMO_OWNER_NAMES = ['Camille Dupont']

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
    startMonth: '2026-01',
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
  useLedger.setState({
    loaded: true,
    transactions: withSalaries(statements, useSettings.getState()),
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
  // Comme `ConvexSync` : un classement modifié déplace aussitôt un salaire de mois ; les libellés
  // choisis restent.
  useSettings.subscribe((settings, previous) => {
    if (settings.assignments === previous.assignments && settings.rules === previous.rules && settings.categories === previous.categories) return
    const naming = new Map(
      useLedger
        .getState()
        .transactions.flatMap((t) => (t.customLabel || t.description ? [[t.id, { label: t.customLabel, description: t.description }] as const] : [])),
    )
    useLedger.setState({ transactions: withNaming(withSalaries(statements, settings), naming) })
  })
  // Accès aux stores depuis la console, pour simuler par exemple une réponse de Gemini.
  Object.assign(window, { budgetteDemo: { useAi, useLedger, useSettings } })
}
