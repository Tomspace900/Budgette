import { create } from 'zustand'
import type { Account } from '@/domain/accounts'
import {
  type Category,
  DEFAULT_SETTINGS,
  envelopesOf,
  FALLBACK,
  goalsOf,
  incomesOf,
  isRequiredCategory,
  type LineKind,
  type PlannedExpense,
  referenceIncomeOf,
  type Rule,
  type SavingsGoal,
  type Settings,
  type StoredSettings,
  type Targets,
  targetsFor,
  withAccountRules,
  withMovedBudget,
  withNewBudget,
  withoutBudget,
  withoutEnvelope,
  withoutLine,
} from '@/domain/settings'
import { mutate, reportSyncError } from '@/lib/convex'
import { api } from '../../convex/_generated/api'
import { toastUndo } from './toast'

interface SettingsState extends Settings {
  /** Classe une opération à la main ; `null` rend la main aux règles. */
  assign: (transactionId: string, categoryId: string | null, options?: { fromAi?: boolean }) => void
  /**
   * Rattache une opération à une dépense prévue, ou l'en détache avec `NOT_PLANNED` ;
   * `null` rend la main aux règles.
   */
  linkPlanned: (transactionId: string, plannedId: string | null) => void
  /** Lisse une dépense sur `months` mois ; `null` la remet dans le budget de son mois. */
  smooth: (transactionId: string, months: number | null) => void
  addRule: (rule: Omit<Rule, 'id'>) => void
  updateRule: (id: string, patch: Partial<Rule>) => void
  removeRule: (id: string) => void
  /** Renvoie l'identifiant de la catégorie créée. */
  addCategory: (name: string) => string
  updateCategory: (id: string, patch: Partial<Pick<Category, 'name' | 'icon' | 'color' | 'nature'>>) => void
  removeCategory: (id: string) => void
  /** Renvoie l'identifiant de l'enveloppe créée. */
  addEnvelope: (name: string) => string
  renameEnvelope: (id: string, name: string) => void
  /** Renvoie l'identifiant du revenu prévu créé. */
  addIncome: (name: string) => string
  renameIncome: (id: string, name: string) => void
  setReferenceIncome: (id: string) => void
  /** Renvoie l'identifiant de la dépense prévue créée. */
  addPlanned: (name: string) => string
  updatePlanned: (id: string, patch: Partial<Omit<PlannedExpense, 'id'>>) => void
  /**
   * Change la périodicité d'une dépense prévue. Ses cibles passent d'un montant par mois à un
   * montant par an (×12) ou l'inverse (÷12) : sa part mensuelle dans le budget ne bouge pas.
   */
  setPlannedPeriod: (id: string, period: 'monthly' | 'yearly') => void
  setProjection: (patch: Partial<Settings['projection']>) => void
  setOwnerNames: (names: string[]) => void
  /** Déclare un compte ; renvoie son identifiant. */
  addAccount: (account: Omit<Account, 'id'>) => string
  /** Renomme un compte, change son type ou son objectif, lui donne le numéro lu dans un relevé ; la banque reste. */
  updateAccount: (id: string, patch: Partial<Pick<Account, 'name' | 'type' | 'number' | 'goal' | 'bankName' | 'aspsp'>>) => void
  /** Retire un compte déclaré et ses règles « compte » ; ses opérations s'effacent côté serveur (`ledger.removeAccount`). */
  removeAccount: (id: string) => void
  /** Renvoie l'identifiant de l'objectif créé. */
  addGoal: (name: string, type: SavingsGoal['type']) => string
  updateGoal: (id: string, patch: Partial<Pick<SavingsGoal, 'name'>>) => void
  setLivretFloor: (amount: number) => void
  /** Ajoute un budget à partir de `from`, repris d'un autre ou vierge (`withNewBudget`). */
  addBudget: (from: string, copy?: string | null) => void
  /** Fait commencer en `to` le budget qui commençait en `from`. */
  moveBudget: (from: string, to: string) => void
  /**
   * Supprime le budget qui commence en `from` : ses mois reviennent au budget d'avant. Une ligne
   * qu'il était seul à porter est supprimée (`prune`).
   */
  removeBudget: (from: string) => void
  /**
   * Retire une dépense prévue, un revenu prévu, une enveloppe (ses catégories vont dans l'enveloppe
   * par défaut) ou un objectif du budget qui commence en `from`. Une ligne qu'aucun budget ne porte
   * plus est supprimée (`prune`).
   */
  removeLine: (kind: LineKind, id: string, from: string) => void
  /** Modifie les cibles à partir du mois donné, sans toucher aux mois antérieurs. */
  setTargets: (from: string, change: (targets: Targets) => Targets) => void
}

const uid = () => crypto.randomUUID().slice(0, 8)
const without = (choices: Record<string, string>, targetId: string) =>
  Object.fromEntries(Object.entries(choices).filter(([, id]) => id !== targetId))

/** Retire les clés à `undefined` avant un envoi vers Convex. */
function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined)) as T
}

/** Une ligne prévue supprimée : ses règles continuent de classer dans leur catégorie, sans elle. */
const detached = (state: Pick<Settings, 'rules' | 'plannedLinks'>, ids: Set<string>) => ({
  rules: state.rules.map((r) => {
    if (r.plannedId === undefined || !ids.has(r.plannedId)) return r
    const { plannedId: _, ...rest } = r
    return rest
  }),
  plannedLinks: Object.fromEntries(Object.entries(state.plannedLinks).filter(([, id]) => !ids.has(id))),
})

/**
 * Mise à jour optimiste locale : supprime les lignes et enveloppes qu'aucun budget ne porte plus,
 * en miroir de `pruneUnusedLines` côté serveur.
 */
function pruneLocal(): void {
  const state = useSettings.getState()
  const used = (kind: LineKind) => new Set(state.targetHistory.flatMap((h) => Object.keys(h.targets[kind])))
  const keep = <T extends { id: string }>(list: T[], kind: LineKind) => {
    const ids = used(kind)
    return list.filter((l) => ids.has(l.id))
  }
  const planned = keep(state.planned, 'planned')
  const incomes = keep(incomesOf(state), 'incomes')
  const goals = keep(goalsOf(state), 'goals')
  const kept = keep(envelopesOf(state), 'envelopes')
  // Il reste toujours une enveloppe.
  const envelopes = kept.length ? kept : envelopesOf(state)
  const gone = new Set(
    [
      ...state.planned.filter((p) => !planned.includes(p)),
      ...incomesOf(state).filter((i) => !incomes.includes(i)),
      ...goalsOf(state).filter((g) => !goals.includes(g)),
    ].map((l) => l.id),
  )
  if (gone.size === 0 && envelopes.length === envelopesOf(state).length) return
  useSettings.setState({
    planned,
    incomes,
    savingsGoals: goals,
    envelopes,
    referenceIncome: referenceIncomeOf({ incomes, referenceIncome: state.referenceIncome }),
    ...detached(state, gone),
    accounts: state.accounts?.map((a) => {
      if (a.goal === undefined || !gone.has(a.goal)) return a
      const { goal: _, ...rest } = a
      return rest
    }),
  })
}

const withChoice = (choices: Record<string, string>, txId: string, id: string | null) => {
  const { [txId]: _, ...rest } = choices
  return id === null ? rest : { ...rest, [txId]: id }
}

// Les curseurs de projection (taux annuel) émettent en continu : on regroupe uniquement ces patches.
const PROJECTION_DEBOUNCE_MS = 300
let projectionTimer: ReturnType<typeof setTimeout> | undefined
let pendingProjection: Partial<Settings['projection']> | null = null

function cancelPendingProjection(): void {
  clearTimeout(projectionTimer)
  projectionTimer = undefined
  pendingProjection = null
}

function scheduleProjectionPatch(patch: Partial<Settings['projection']>): void {
  pendingProjection = { ...pendingProjection, ...patch }
  clearTimeout(projectionTimer)
  projectionTimer = setTimeout(() => {
    const toSend = pendingProjection
    projectionTimer = undefined
    pendingProjection = null
    if (toSend) {
      mutate(api.settings.setProjection, { patch: stripUndefined(toSend) }).catch(reportSyncError)
    }
  }, PROJECTION_DEBOUNCE_MS)
}

export const useSettings = create<SettingsState>()((set) => ({
  ...DEFAULT_SETTINGS,

  // Les classements manuels vivent dans Convex : affichage immédiat, puis écriture serveur.
  assign: (transactionId, categoryId, options) => {
    set(({ assignments }) => ({ assignments: withChoice(assignments, transactionId, categoryId) }))
    mutate(api.annotations.assign, { txId: transactionId, categoryId, fromAi: options?.fromAi }).catch(reportSyncError)
  },
  smooth: (transactionId, months) => {
    set(({ smoothing }) => {
      const { [transactionId]: _, ...rest } = smoothing
      return { smoothing: months === null ? rest : { ...rest, [transactionId]: months } }
    })
    mutate(api.annotations.setSmoothing, { txId: transactionId, months }).catch(reportSyncError)
  },
  linkPlanned: (transactionId, plannedId) => {
    set(({ plannedLinks }) => ({ plannedLinks: withChoice(plannedLinks, transactionId, plannedId) }))
    mutate(api.annotations.linkPlanned, { txId: transactionId, plannedId }).catch(reportSyncError)
  },

  // Une règle créée par l'utilisateur passe devant les règles existantes.
  addRule: (rule) => {
    const id = uid()
    const clean = stripUndefined({ ...rule })
    set(({ rules }) => ({ rules: [{ ...clean, id }, ...rules] }))
    mutate(api.settings.addRule, { id, ...clean }).catch(reportSyncError)
  },
  updateRule: (id, patch) => {
    let updated: Rule | undefined
    set(({ rules }) => ({
      rules: rules.map((r) => {
        if (r.id !== id) return r
        updated = stripUndefined({ ...r, ...patch })
        return updated
      }),
    }))
    if (updated) {
      const { id: _id, ...fields } = updated
      mutate(api.settings.updateRule, { id, rule: fields }).catch(reportSyncError)
    }
  },
  removeRule: (id) => {
    set(({ rules }) => ({ rules: rules.filter((r) => r.id !== id) }))
    mutate(api.settings.removeRule, { id }).catch(reportSyncError)
  },

  addCategory: (name) => {
    const id = uid()
    // « Divers », catégorie de repli, reste en fin de liste ; une catégorie créée rejoint son
    // enveloppe dans chaque budget tant qu'on ne lui en choisit pas une autre (`envelopeOf`).
    set((state) => ({
      categories: state.categories.toSpliced(
        state.categories.findIndex((c) => c.id === FALLBACK),
        0,
        { id, name, nature: 'expense' },
      ),
    }))
    mutate(api.settings.addCategory, { id, name }).catch(reportSyncError)
    return id
  },
  updateCategory: (id, patch) => {
    set(({ categories }) => ({
      categories: categories.map((c) => (c.id === id ? stripUndefined({ ...c, ...patch }) : c)),
    }))
    const wire = {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...('icon' in patch ? { icon: patch.icon ?? null } : {}),
      ...('color' in patch ? { color: patch.color ?? null } : {}),
      ...(patch.nature !== undefined ? { nature: patch.nature } : {}),
    }
    mutate(api.settings.updateCategory, { id, patch: wire }).catch(reportSyncError)
  },
  removeCategory: (id) => {
    if (isRequiredCategory(id)) return
    set(({ categories, rules, assignments, targetHistory }) => ({
      categories: categories.filter((c) => c.id !== id),
      // Une règle qui rattache aussi à une dépense prévue garde ce rôle, en « Divers ».
      rules: rules.flatMap((r) => (r.categoryId !== id ? [r] : r.plannedId ? [{ ...r, categoryId: FALLBACK }] : [])),
      assignments: without(assignments, id),
      targetHistory: targetHistory.map((h) => {
        const { [id]: _, ...parts } = h.targets.parts
        return { ...h, targets: { ...h.targets, parts } }
      }),
    }))
    mutate(api.settings.removeCategory, { id }).catch(reportSyncError)
  },

  addEnvelope: (name) => {
    const id = uid()
    set((state) => ({ envelopes: [...envelopesOf(state), { id, name }] }))
    mutate(api.settings.addBudgetLine, { id, kind: 'envelope', name }).catch(reportSyncError)
    return id
  },
  renameEnvelope: (id, name) => {
    set((state) => ({ envelopes: envelopesOf(state).map((e) => (e.id === id ? { ...e, name } : e)) }))
    mutate(api.settings.updateBudgetLine, { id, patch: { name } }).catch(reportSyncError)
  },
  addIncome: (name) => {
    const id = uid()
    set((state) => ({ incomes: [...incomesOf(state), { id, name }] }))
    mutate(api.settings.addBudgetLine, { id, kind: 'income', name }).catch(reportSyncError)
    return id
  },
  renameIncome: (id, name) => {
    set((state) => ({ incomes: incomesOf(state).map((i) => (i.id === id ? { ...i, name } : i)) }))
    mutate(api.settings.updateBudgetLine, { id, patch: { name } }).catch(reportSyncError)
  },
  setReferenceIncome: (referenceIncome) => {
    set({ referenceIncome })
    mutate(api.settings.setReferenceIncome, { referenceIncome }).catch(reportSyncError)
  },

  addPlanned: (name) => {
    const id = uid()
    set(({ planned }) => ({ planned: [...planned, { id, name }] }))
    mutate(api.settings.addBudgetLine, { id, kind: 'planned', name }).catch(reportSyncError)
    return id
  },
  updatePlanned: (id, patch) => {
    set(({ planned }) => ({ planned: planned.map((p) => (p.id === id ? stripUndefined({ ...p, ...patch }) : p)) }))
    mutate(api.settings.updateBudgetLine, { id, patch: stripUndefined(patch) }).catch(reportSyncError)
  },
  setPlannedPeriod: (id, period) => {
    let changed = false
    set(({ planned, targetHistory }) => {
      const current = planned.find((p) => p.id === id)
      if (!current || (current.period ?? 'monthly') === period) return {}
      changed = true
      const convert = (amount: number) => (period === 'yearly' ? amount * 12 : Math.round(amount / 12))
      return {
        planned: planned.map((p) => (p.id === id ? { ...p, period } : p)),
        targetHistory: targetHistory.map((h) =>
          h.targets.planned[id] === undefined
            ? h
            : { ...h, targets: { ...h.targets, planned: { ...h.targets.planned, [id]: convert(h.targets.planned[id]) } } },
        ),
      }
    })
    if (changed) mutate(api.settings.setPlannedPeriod, { id, period }).catch(reportSyncError)
  },

  setTargets: (from, change) => {
    let nextTargets: Targets | undefined
    set((state) => {
      nextTargets = change(targetsFor(state, from))
      const history = state.targetHistory.filter((h) => h.from !== from)
      return {
        targetHistory: [...history, { from, targets: nextTargets }].sort((a, b) => a.from.localeCompare(b.from)),
      }
    })
    if (nextTargets) mutate(api.settings.setTargets, { from, targets: nextTargets }).catch(reportSyncError)
  },

  setProjection: (patch) => {
    set(({ projection }) => ({ projection: { ...projection, ...patch } }))
    scheduleProjectionPatch(patch)
  },
  setOwnerNames: (ownerNames) => {
    set({ ownerNames })
    mutate(api.settings.setOwnerNames, { ownerNames }).catch(reportSyncError)
  },
  addAccount: (account) => {
    const id = uid()
    const clean = stripUndefined({ ...account })
    set(({ accounts = [] }) => ({ accounts: [...accounts, { id, ...clean }] }))
    mutate(api.settings.addAccount, { id, ...clean }).catch(reportSyncError)
    return id
  },
  updateAccount: (id, patch) => {
    set(({ accounts = [] }) => ({
      accounts: accounts.map((a) => (a.id === id ? stripUndefined({ ...a, ...patch }) : a)),
    }))
    const wire = {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.type !== undefined ? { type: patch.type } : {}),
      ...('bankName' in patch ? { bankName: patch.bankName ?? null } : {}),
      ...('aspsp' in patch ? { aspsp: patch.aspsp ?? null } : {}),
      ...('number' in patch ? { number: patch.number ?? null } : {}),
      ...('goal' in patch ? { goal: patch.goal ?? null } : {}),
    }
    mutate(api.settings.updateAccount, { id, patch: wire }).catch(reportSyncError)
  },
  removeAccount: (id) => {
    set(({ accounts = [], rules, accountRules }) => ({
      accounts: accounts.filter((a) => a.id !== id),
      rules: rules.filter((r) => r.account !== id),
      accountRules: accountRules?.filter((a) => a !== id),
    }))
    mutate(api.settings.removeAccount, { id }).catch(reportSyncError)
  },
  addGoal: (name, type) => {
    const id = uid()
    set((state) => ({ savingsGoals: [...goalsOf(state), { id, name, type }] }))
    mutate(api.settings.addBudgetLine, { id, kind: 'goal', name, goalType: type }).catch(reportSyncError)
    return id
  },
  updateGoal: (id, patch) => {
    set((state) => ({ savingsGoals: goalsOf(state).map((g) => (g.id === id ? { ...g, ...patch } : g)) }))
    mutate(api.settings.updateBudgetLine, { id, patch: stripUndefined(patch) }).catch(reportSyncError)
  },
  setLivretFloor: (livretFloor) => {
    set({ livretFloor })
    mutate(api.settings.setLivretFloor, { amount: livretFloor }).catch(reportSyncError)
  },
  addBudget: (from, copy) => {
    set(({ targetHistory }) => ({ targetHistory: withNewBudget(targetHistory, from, copy) }))
    mutate(api.settings.addBudget, { from, ...(copy !== undefined ? { copy } : {}) }).catch(reportSyncError)
  },
  moveBudget: (from, to) => {
    set(({ targetHistory }) => ({ targetHistory: withMovedBudget(targetHistory, from, to) }))
    mutate(api.settings.moveBudget, { from, to }).catch(reportSyncError)
  },
  removeBudget: (from) => {
    set(({ targetHistory }) => ({ targetHistory: withoutBudget(targetHistory, from) }))
    pruneLocal()
    mutate(api.settings.removeBudget, { from }).catch(reportSyncError)
  },
  removeLine: (kind, id, from) => {
    const remove = (t: Targets) => (kind === 'envelopes' ? withoutEnvelope(t, id) : withoutLine(t, kind, id))
    set(({ targetHistory }) => ({
      targetHistory: targetHistory.map((h) => (h.from === from ? { ...h, targets: remove(h.targets) } : h)),
    }))
    pruneLocal()
    mutate(api.settings.removeLine, { kind, id, from }).catch(reportSyncError)
  },
}))

/** Les réglages synchronisés : tout sauf les choix faits sur les opérations, qui ont leur propre table. */
function syncedPart(state: Settings): StoredSettings {
  return {
    livretFloor: state.livretFloor,
    ownerNames: state.ownerNames ?? [],
    accounts: state.accounts ?? [],
    accountRules: state.accountRules ?? [],
    categories: state.categories,
    envelopes: envelopesOf(state),
    incomes: incomesOf(state),
    savingsGoals: goalsOf(state),
    planned: state.planned,
    ...(state.referenceIncome !== undefined ? { referenceIncome: state.referenceIncome } : {}),
    rules: state.rules,
    targetHistory: state.targetHistory,
    projection: state.projection,
  }
}

/** Forme stricte attendue par `api.settings.restore` (aucun champ `undefined`, natures explicites). */
function toPersisted(stored: StoredSettings) {
  return {
    livretFloor: stored.livretFloor,
    ownerNames: stored.ownerNames ?? [],
    accounts: (stored.accounts ?? []).map((a) => stripUndefined({ ...a })),
    accountRules: stored.accountRules ?? [],
    categories: stored.categories.map((c) => stripUndefined({ ...c, nature: c.nature ?? ('expense' as const) })),
    envelopes: envelopesOf(stored),
    incomes: incomesOf(stored),
    savingsGoals: goalsOf(stored),
    planned: stored.planned.map((p) => stripUndefined({ ...p })),
    ...(stored.referenceIncome !== undefined ? { referenceIncome: stored.referenceIncome } : {}),
    rules: stored.rules.map((r) => stripUndefined({ ...r })),
    targetHistory: stored.targetHistory,
    projection: stored.projection,
  }
}

/** État des réglages à un instant donné, pour pouvoir défaire une suppression. */
export function snapshotSettings(): Settings {
  const state = useSettings.getState()
  return {
    ...syncedPart(state),
    assignments: state.assignments,
    plannedLinks: state.plannedLinks,
    smoothing: state.smoothing,
  }
}

/**
 * Remet les réglages d'un instantané. Les choix manuels effacés entre-temps sont réécrits un
 * par un ; ceux venus de Gemini reviennent comme des classements manuels.
 */
export function restoreSettings(snapshot: Settings): void {
  const { assignments, plannedLinks } = useSettings.getState()
  cancelPendingProjection()
  const stored = syncedPart(snapshot)
  useSettings.setState(stored)
  mutate(api.settings.restore, { settings: toPersisted(stored) }).catch(reportSyncError)
  for (const [txId, categoryId] of Object.entries(snapshot.assignments)) {
    if (assignments[txId] !== categoryId) useSettings.getState().assign(txId, categoryId)
  }
  for (const [txId, plannedId] of Object.entries(snapshot.plannedLinks)) {
    if (plannedLinks[txId] !== plannedId) useSettings.getState().linkPlanned(txId, plannedId)
  }
}

/** Remplace les réglages (restauration d'une sauvegarde JSON) et attend l'écriture serveur. */
export async function restoreStoredSettings(stored: StoredSettings): Promise<void> {
  cancelPendingProjection()
  const persisted = toPersisted(stored)
  useSettings.setState(persisted)
  await mutate(api.settings.restore, { settings: persisted })
}

/** Applique un changement des réglages et propose de revenir en arrière, plutôt que de demander confirmation. */
export function changeWithUndo(message: string, change: () => void): void {
  const snapshot = snapshotSettings()
  change()
  toastUndo(message, () => restoreSettings(snapshot))
}

/** Supprime tout de suite et propose de revenir en arrière. */
export const removeWithUndo = changeWithUndo

/** Reçoit les réglages du serveur ; `null` signifie qu'aucun n'a encore été enregistré. */
export function receiveRemoteSettings(remote: StoredSettings | null): void {
  const next = remote ?? syncedPart(DEFAULT_SETTINGS)
  if (pendingProjection) {
    useSettings.setState({ ...next, projection: { ...next.projection, ...pendingProjection } })
  } else {
    useSettings.setState(next)
  }
}

/**
 * Donne leur règle aux comptes d'épargne et de placement déclarés qui n'en ont jamais reçu
 * (`withAccountRules`). À appeler une fois les réglages du serveur reçus.
 */
export function ensureAccountRules(): void {
  const next = withAccountRules(useSettings.getState())
  if (!next) return
  useSettings.setState(next)
  mutate(api.settings.ensureAccountRules, {}).catch(reportSyncError)
}
