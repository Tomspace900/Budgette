import { type Settings, SETTINGS_VERSION } from './settings'
import type { AccountId, Transaction } from './types'

export interface LedgerData {
  transactions: Transaction[]
  imports: unknown[]
  closingBalances: Record<AccountId, { amount: number; asOf: string }>
  exceptionalIds: string[]
  /** Libellés choisis et descriptions ; absent des sauvegardes d'avant les libellés. */
  naming?: NamingEntry[]
}

/** Libellé choisi et description d'une opération, dans une sauvegarde. */
export interface NamingEntry {
  txId: string
  label?: string
  description?: string
}

/** Sauvegarde complète : relevés importés et réglages. La clé API n'en fait jamais partie. */
export interface Backup {
  app: 'budgette'
  version: 1
  exportedAt: string
  settingsVersion: number
  ledger: LedgerData
  settings: Settings
}

export function buildBackup(ledger: LedgerData, settings: Settings, now: Date): Backup {
  return {
    app: 'budgette',
    version: 1,
    exportedAt: now.toISOString(),
    settingsVersion: SETTINGS_VERSION,
    ledger: {
      // Le libellé choisi et la description sont des annotations : sauvegardés à part.
      transactions: ledger.transactions.map(({ customLabel: _label, description: _description, ...t }) => t),
      naming: ledger.transactions.flatMap((t) =>
        t.customLabel || t.description
          ? [{ txId: t.id, ...(t.customLabel ? { label: t.customLabel } : {}), ...(t.description ? { description: t.description } : {}) }]
          : [],
      ),
      imports: ledger.imports,
      closingBalances: ledger.closingBalances,
      exceptionalIds: ledger.exceptionalIds,
    },
    // On ne garde que les données, pas les fonctions du store.
    settings: {
      startMonth: settings.startMonth,
      livretFloor: settings.livretFloor,
      tranches: settings.tranches,
      categories: settings.categories,
      planned: settings.planned,
      rules: settings.rules,
      targetHistory: settings.targetHistory,
      ownerNames: settings.ownerNames,
      accounts: settings.accounts,
      accountRules: settings.accountRules,
      savingsGoals: settings.savingsGoals,
      envelopes: settings.envelopes,
      incomes: settings.incomes,
      referenceIncome: settings.referenceIncome,
      reviewDismissed: settings.reviewDismissed,
      assignments: settings.assignments,
      plannedLinks: settings.plannedLinks,
      smoothing: settings.smoothing,
      projection: settings.projection,
    },
  }
}

/** Valide un fichier de sauvegarde et met ses réglages au format courant. */
export function parseBackup(text: string): { ledger: LedgerData; settings: Settings } {
  let data: Partial<Backup>
  try {
    data = JSON.parse(text) as Partial<Backup>
  } catch {
    throw new Error("Ce fichier n'est pas une sauvegarde Budgette (JSON illisible).")
  }
  const ledger = data?.ledger
  const valid =
    data?.app === 'budgette' &&
    Array.isArray(ledger?.transactions) &&
    ledger.transactions.every(
      (t) => typeof t?.id === 'string' && typeof t.amount === 'number' && typeof t.date === 'string',
    ) &&
    typeof data.settings === 'object' &&
    data.settings !== null
  if (!valid || !ledger) throw new Error("Ce fichier n'est pas une sauvegarde Budgette.")
  if ((data.version ?? 0) > 1) {
    throw new Error('Cette sauvegarde vient d’une version plus récente de Budgette.')
  }
  // Un format plus ancien n'est pas converti : la conversion remettait catégories, règles et
  // classements à leur état d'origine sans prévenir.
  if ((data.settingsVersion ?? 0) < SETTINGS_VERSION) {
    throw new Error('Cette sauvegarde est d’un format trop ancien pour être restaurée.')
  }
  return {
    ledger: {
      transactions: ledger.transactions,
      imports: Array.isArray(ledger.imports) ? ledger.imports : [],
      closingBalances: ledger.closingBalances ?? {},
      exceptionalIds: Array.isArray(ledger.exceptionalIds) ? ledger.exceptionalIds : [],
      naming: Array.isArray(ledger.naming) ? ledger.naming.filter((n) => typeof n?.txId === 'string') : [],
    },
    // Une sauvegarde d'avant le lissage n'en a pas.
    settings: { ...(data.settings as Settings), smoothing: (data.settings as Partial<Settings>).smoothing ?? {} },
  }
}
