import type { Account } from './accounts'
import {
  type Category,
  type CategoryNature,
  DEFAULT_ENVELOPES,
  DEFAULT_GOALS,
  DEFAULT_INCOMES,
  DEFAULT_SETTINGS,
  type Envelope,
  type ExpectedIncome,
  missingRequiredCategories,
  type PlannedExpense,
  referenceIncomeOf,
  type Rule,
  type SavingsGoal,
  type Settings,
  SETTINGS_VERSION,
  type Targets,
} from './settings'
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
      livretFloor: settings.livretFloor,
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
      assignments: settings.assignments,
      plannedLinks: settings.plannedLinks,
      smoothing: settings.smoothing,
      projection: settings.projection,
    },
  }
}

const VALID_NATURES = new Set<CategoryNature>(['expense', 'income', 'savings', 'internal'])

/** Nettoie une opération d'une sauvegarde (l'ancien flux `self` devient `internal`). */
function cleanTransaction(raw: Record<string, unknown>): Transaction {
  const { customLabel: _label, description: _description, share: _share, ...rest } = raw
  const flow = rest.flow === 'self' ? 'internal' : rest.flow
  return { ...rest, flow } as Transaction
}

/** Nettoie les réglages d'une sauvegarde en ignorant les anciens champs morts. */
function cleanSettings(raw: Record<string, unknown>): Settings {
  const rawCategories = Array.isArray(raw.categories) ? (raw.categories as Record<string, unknown>[]) : DEFAULT_SETTINGS.categories
  const categories: Category[] = rawCategories.map((c) => {
    const rawNature = c.nature
    const nature: CategoryNature =
      rawNature === 'salary'
        ? 'income'
        : typeof rawNature === 'string' && VALID_NATURES.has(rawNature as CategoryNature)
          ? (rawNature as CategoryNature)
          : 'expense'
    return {
      id: String(c.id),
      name: String(c.name),
      nature,
      ...(typeof c.icon === 'string' ? { icon: c.icon } : {}),
      ...(typeof c.color === 'string' ? { color: c.color } : {}),
    }
  })
  const missing = missingRequiredCategories(categories)
  const fullCategories = [...categories, ...missing]

  const envelopes: Envelope[] =
    Array.isArray(raw.envelopes) && raw.envelopes.length > 0
      ? (raw.envelopes as Record<string, unknown>[]).map((e) => ({ id: String(e.id), name: String(e.name) }))
      : DEFAULT_ENVELOPES

  const incomes: ExpectedIncome[] = Array.isArray(raw.incomes)
    ? (raw.incomes as Record<string, unknown>[]).map((i) => ({ id: String(i.id), name: String(i.name) }))
    : DEFAULT_INCOMES

  const savingsGoals: SavingsGoal[] = Array.isArray(raw.savingsGoals)
    ? (raw.savingsGoals as Record<string, unknown>[]).map((g) => ({
        id: String(g.id),
        name: String(g.name),
        type: g.type === 'investment' ? 'investment' : 'savings',
      }))
    : DEFAULT_GOALS

  const planned: PlannedExpense[] = Array.isArray(raw.planned)
    ? (raw.planned as Record<string, unknown>[]).map((p) => ({
        id: String(p.id),
        name: String(p.name),
        ...(p.period === 'monthly' || p.period === 'yearly' ? { period: p.period } : {}),
      }))
    : []

  const rules: Rule[] = Array.isArray(raw.rules)
    ? (raw.rules as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        categoryId: String(r.categoryId),
        ...(typeof r.plannedId === 'string' ? { plannedId: r.plannedId } : {}),
        ...(typeof r.contains === 'string' ? { contains: r.contains } : {}),
        ...(typeof r.amount === 'number' ? { amount: r.amount } : {}),
        ...(Array.isArray(r.mcc) ? { mcc: r.mcc.map(String) } : {}),
        ...(typeof r.merchant === 'string' ? { merchant: r.merchant } : {}),
        ...(typeof r.account === 'string' ? { account: r.account } : {}),
      }))
    : []

  const accounts: Account[] = Array.isArray(raw.accounts)
    ? (raw.accounts as Record<string, unknown>[]).map((a) => {
        const rawAspsp = a.aspsp as Record<string, unknown> | undefined
        const aspsp =
          rawAspsp && typeof rawAspsp.name === 'string' && typeof rawAspsp.country === 'string'
            ? { name: rawAspsp.name, country: rawAspsp.country }
            : undefined
        return {
          id: String(a.id),
          bank: String(a.bank),
          type: a.type as Account['type'],
          name: String(a.name),
          ...(typeof a.bankName === 'string' ? { bankName: a.bankName } : {}),
          ...(aspsp !== undefined ? { aspsp } : {}),
          ...(typeof a.number === 'string' ? { number: a.number } : {}),
          ...(typeof a.goal === 'string' ? { goal: a.goal } : {}),
          ...(typeof a.syncFrom === 'string' ? { syncFrom: a.syncFrom } : {}),
        }
      })
    : []

  const targetHistory: { from: string; targets: Targets }[] = Array.isArray(raw.targetHistory)
    ? (raw.targetHistory as { from: string; targets?: Record<string, unknown> }[]).map((h) => {
        const t = h.targets ?? {}
        return {
          from: String(h.from),
          targets: {
            incomes: (t.incomes as Record<string, number>) ?? {},
            envelopes: (t.envelopes as Record<string, number>) ?? {},
            goals: (t.goals as Record<string, number>) ?? {},
            planned: (t.planned as Record<string, number>) ?? {},
            parts: (t.parts as Record<string, string>) ?? {},
            defaultEnvelope: typeof t.defaultEnvelope === 'string' ? t.defaultEnvelope : '',
          },
        }
      })
    : DEFAULT_SETTINGS.targetHistory

  const rawProj = (raw.projection ?? {}) as Record<string, unknown>
  const projection = {
    annualRate: typeof rawProj.annualRate === 'number' ? rawProj.annualRate : DEFAULT_SETTINGS.projection.annualRate,
    years: typeof rawProj.years === 'number' ? rawProj.years : DEFAULT_SETTINGS.projection.years,
    peaValue: typeof rawProj.peaValue === 'number' ? rawProj.peaValue : null,
    peaOpening: typeof rawProj.peaOpening === 'number' ? rawProj.peaOpening : 0,
  }

  const referenceIncome = referenceIncomeOf({
    incomes,
    referenceIncome: typeof raw.referenceIncome === 'string' ? raw.referenceIncome : undefined,
  })

  return {
    livretFloor: typeof raw.livretFloor === 'number' ? raw.livretFloor : 0,
    ownerNames: Array.isArray(raw.ownerNames) ? raw.ownerNames.map(String) : [],
    accounts,
    accountRules: Array.isArray(raw.accountRules) ? raw.accountRules.map(String) : [],
    categories: fullCategories,
    envelopes,
    incomes,
    savingsGoals,
    planned,
    ...(referenceIncome !== undefined ? { referenceIncome } : {}),
    rules,
    targetHistory,
    projection,
    assignments: (raw.assignments as Record<string, string>) ?? {},
    plannedLinks: (raw.plannedLinks as Record<string, string>) ?? {},
    smoothing: (raw.smoothing as Record<string, number>) ?? {},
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
      transactions: (ledger.transactions as unknown as Record<string, unknown>[]).map(cleanTransaction),
      imports: Array.isArray(ledger.imports) ? ledger.imports : [],
      closingBalances: ledger.closingBalances ?? {},
      exceptionalIds: Array.isArray(ledger.exceptionalIds) ? ledger.exceptionalIds : [],
      naming: Array.isArray(ledger.naming) ? ledger.naming.filter((n) => typeof n?.txId === 'string') : [],
    },
    settings: cleanSettings(data.settings as unknown as Record<string, unknown>),
  }
}
