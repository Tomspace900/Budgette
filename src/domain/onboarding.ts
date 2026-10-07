import { type AccountType, freeAccountId } from './accounts'
import {
  type CategoryNature,
  cushionTarget,
  DEFAULT_ENVELOPES,
  DEFAULT_GOALS,
  DEFAULT_INCOMES,
  DEFAULT_SETTINGS,
  isRequiredCategory,
  natureOf,
  type SavingsGoal,
  type StoredSettings,
  type Targets,
  withAccountRules,
} from './settings'
import type { AccountId, Bank } from './types'

/** Compte saisi au démarrage : banque, type et nom, sans numéro. */
export interface DraftAccount {
  /** Clé de la ligne dans le brouillon ; l'identifiant du compte se calcule à la fin. */
  key: string
  bank: Bank
  type: AccountType
  name: string
  /** Objectif d'épargne choisi quand son type en a plusieurs. */
  goal?: string
}

export interface DraftCategory {
  id: string
  name: string
  nature: CategoryNature
  /** Enveloppe d'une dépense. */
  part?: string
  /** Décochée, la catégorie n'est pas créée ; les indispensables le sont toujours. */
  enabled: boolean
}

/** Ligne du budget avec son montant en centimes : par mois, ou par an pour une annuelle. */
export interface DraftLine {
  id: string
  name: string
  amount: number
}

export interface DraftPlanned extends DraftLine {
  period: 'monthly' | 'yearly'
}

export interface DraftGoal extends DraftLine {
  type: SavingsGoal['type']
}

/** Tout ce que le démarrage demande, avant d'écrire les réglages. */
export interface OnboardingDraft {
  /** Nom tel que les banques l'écrivent : il reconnaît les virements entre mes comptes. */
  name: string
  accounts: DraftAccount[]
  envelopes: DraftLine[]
  categories: DraftCategory[]
  incomes: DraftLine[]
  referenceIncome?: string
  planned: DraftPlanned[]
  goals: DraftGoal[]
  startMonth: string
  livretFloor: number
}

export const ONBOARDING_STEPS = ['name', 'accounts', 'categories', 'budget', 'start', 'summary'] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

/** Brouillon de départ : les catégories, enveloppes, revenu prévu et objectifs d'une base vierge. */
export function initialDraft(month: string): OnboardingDraft {
  return {
    name: '',
    accounts: [],
    envelopes: DEFAULT_ENVELOPES.map((e) => ({ ...e, amount: 0 })),
    categories: DEFAULT_SETTINGS.categories.map((c) => ({
      id: c.id,
      name: c.name,
      nature: natureOf(c.id, DEFAULT_SETTINGS),
      ...(c.part ? { part: c.part } : {}),
      enabled: true,
    })),
    incomes: DEFAULT_INCOMES.map((i) => ({ ...i, amount: 0 })),
    referenceIncome: DEFAULT_SETTINGS.referenceIncome,
    planned: [],
    goals: DEFAULT_GOALS.map((g) => ({ ...g, amount: 0 })),
    startMonth: month,
    livretFloor: 0,
  }
}

const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'compte'

/**
 * Identifiant d'un compte saisi : celui des relevés Trade Republic (`tr`, `pea`), que l'import
 * reconnaît à coup sûr ; sinon la banque et le nom. Un compte BoursoBank ou Caisse d'Épargne,
 * sans numéro, est proposé au premier import qui le concerne.
 */
export function accountIdFor(account: Pick<DraftAccount, 'bank' | 'type' | 'name'>, taken: readonly AccountId[]): AccountId {
  const tr = account.bank === 'traderepublic' && { current: 'tr', investment: 'pea', savings: undefined }[account.type]
  return freeAccountId(tr || `${account.bank}:${slug(account.name)}`, taken)
}

/** Catégories retenues : celles cochées, et toujours les indispensables. */
export function keptCategories(draft: Pick<OnboardingDraft, 'categories'>): DraftCategory[] {
  return draft.categories.filter((c) => c.enabled || isRequiredCategory(c.id))
}

/** Cibles du mois de départ ; les champs d'avant les lignes restent à zéro, les lignes les couvrent toutes. */
export function draftTargets(draft: OnboardingDraft): Targets {
  const amounts = (lines: DraftLine[]) => Object.fromEntries(lines.map((l) => [l.id, l.amount]))
  return {
    salary: 0,
    envelope: 0,
    envelopeGroceries: 0,
    dca: 0,
    livretProvision: 0,
    incomes: amounts(draft.incomes),
    envelopes: amounts(draft.envelopes),
    goals: amounts(draft.goals),
    planned: amounts(draft.planned),
  }
}

/** Marge prévue du brouillon : revenus prévus moins dépenses prévues, enveloppes et objectifs. */
export function draftCushion(draft: OnboardingDraft): number {
  return cushionTarget(
    { planned: draft.planned, savingsGoals: draft.goals, envelopes: draft.envelopes, incomes: draft.incomes },
    draftTargets(draft),
  )
}

const sum = (lines: DraftLine[]) => lines.reduce((s, l) => s + l.amount, 0)

/** Totaux par mois du brouillon (une annuelle pour un douzième), et la marge prévue. */
export function draftTotals(draft: OnboardingDraft) {
  return {
    incomes: sum(draft.incomes),
    planned: draft.planned.reduce((s, p) => s + (p.period === 'yearly' ? Math.round(p.amount / 12) : p.amount), 0),
    envelopes: sum(draft.envelopes),
    goals: sum(draft.goals),
    cushion: draftCushion(draft),
  }
}

/**
 * Réglages d'un démarrage, prêts à enregistrer : nom, comptes, catégories, budget et mois de
 * départ, avec la règle de chaque livret et placement. Aucune autre règle.
 */
export function buildSettings(draft: OnboardingDraft): StoredSettings {
  const envelopes = draft.envelopes.map(({ id, name }) => ({ id, name: name.trim() }))
  const savingsGoals = draft.goals.map(({ id, name, type }) => ({ id, name: name.trim(), type }))
  const categories = keptCategories(draft).map(({ id, name, nature, part }) => ({
    id,
    name: name.trim(),
    nature,
    // Une dépense a toujours une enveloppe existante : la sienne, sinon la première.
    ...(nature === 'expense' ? { part: envelopes.some((e) => e.id === part) ? part : envelopes[0].id } : {}),
  }))
  const taken: AccountId[] = []
  const accounts = draft.accounts.map(({ bank, type, name, goal }) => {
    const id = accountIdFor({ bank, type, name }, taken)
    taken.push(id)
    const ownGoal = savingsGoals.some((g) => g.id === goal && g.type === type)
    return { id, bank, type, name: name.trim(), ...(ownGoal ? { goal } : {}) }
  })
  const incomes = draft.incomes.map(({ id, name }) => ({ id, name: name.trim() }))
  const referenceIncome = (incomes.find((i) => i.id === draft.referenceIncome) ?? incomes[0])?.id
  const name = draft.name.trim()
  const { assignments: _a, plannedLinks: _p, smoothing: _s, referenceIncome: _r, ...defaults } = DEFAULT_SETTINGS
  const settings: StoredSettings = {
    ...defaults,
    startMonth: draft.startMonth,
    livretFloor: draft.livretFloor,
    categories,
    envelopes,
    incomes,
    ...(referenceIncome !== undefined ? { referenceIncome } : {}),
    planned: draft.planned.map(({ id, name, period }) => ({ id, name: name.trim(), period })),
    savingsGoals,
    rules: [],
    targetHistory: [{ from: draft.startMonth, targets: draftTargets(draft) }],
    ownerNames: name ? [name] : [],
    accounts,
  }
  return { ...settings, ...withAccountRules(settings, accounts) }
}

const blank = (text: string) => text.trim() === ''
const duplicated = (names: string[]) => {
  const keys = names.map((n) => n.trim().toLowerCase())
  return keys.some((k, i) => keys.indexOf(k) !== i)
}

/** Ce qui empêche de passer l'étape, ou `null`. */
export function stepError(draft: OnboardingDraft, step: OnboardingStep): string | null {
  switch (step) {
    case 'name':
      return blank(draft.name) ? 'Nom manquant' : null
    case 'accounts':
      if (draft.accounts.length === 0) return 'Au moins un compte'
      if (draft.accounts.some((a) => blank(a.name))) return 'Compte sans nom'
      return duplicated(draft.accounts.map((a) => a.name)) ? 'Deux comptes portent le même nom' : null
    case 'categories': {
      if (draft.envelopes.length === 0) return 'Au moins une enveloppe'
      if (draft.envelopes.some((e) => blank(e.name))) return 'Enveloppe sans nom'
      if (duplicated(draft.envelopes.map((e) => e.name))) return 'Deux enveloppes portent le même nom'
      const kept = keptCategories(draft)
      if (kept.some((c) => blank(c.name))) return 'Catégorie sans nom'
      return duplicated(kept.map((c) => c.name)) ? 'Deux catégories portent le même nom' : null
    }
    case 'budget':
      return [...draft.incomes, ...draft.planned, ...draft.goals].some((l) => blank(l.name)) ? 'Ligne sans nom' : null
    case 'start':
      return /^\d{4}-(0[1-9]|1[0-2])$/.test(draft.startMonth) ? null : 'Mois de départ manquant'
    case 'summary':
      return ONBOARDING_STEPS.slice(0, -1).map((s) => stepError(draft, s)).find((e) => e !== null) ?? null
  }
}
