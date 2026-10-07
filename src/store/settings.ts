import { create } from 'zustand'
import { type Account, knownAccounts, newAccountId } from '@/domain/accounts'
import {
  type Category,
  DEFAULT_SETTINGS,
  envelopeOf,
  envelopesOf,
  goalsOf,
  incomesOf,
  referenceIncomeOf,
  type SavingsGoal,
  FALLBACK,
  isRequiredCategory,
  normalizeSettings,
  type PlannedExpense,
  type Rule,
  type SavedSettings,
  type Settings,
  type StoredSettings,
  type Targets,
  targetsFor,
  withAccountRules,
} from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { mutate, reportSyncError } from '@/lib/convex'
import { toastUndo } from './toast'
import { api } from '../../convex/_generated/api'

interface SettingsState extends Settings {
  /** Des réglages sont enregistrés sur le serveur ; une base vierge n'en a pas avant le démarrage. */
  saved: boolean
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
  updateCategory: (id: string, patch: Partial<Pick<Category, 'name' | 'icon' | 'color' | 'nature' | 'part' | 'plannedId'>>) => void
  removeCategory: (id: string) => void
  /** Remet une catégorie standard retirée, avec son identifiant et à sa place. */
  addDefaultCategory: (id: string) => void
  /** Renvoie l'identifiant de l'enveloppe créée. */
  addEnvelope: (name: string) => string
  renameEnvelope: (id: string, name: string) => void
  /** Ses catégories rejoignent la première autre enveloppe ; la dernière enveloppe reste. */
  removeEnvelope: (id: string) => void
  /** Renvoie l'identifiant du revenu prévu créé. */
  addIncome: (name: string) => string
  renameIncome: (id: string, name: string) => void
  /** Ses catégories deviennent d'autres revenus ; s'il était la référence, le premier restant l'est. */
  removeIncome: (id: string) => void
  setReferenceIncome: (id: string) => void
  /** Renvoie l'identifiant de la dépense prévue créée. */
  addPlanned: (name: string) => string
  updatePlanned: (id: string, patch: Partial<Omit<PlannedExpense, 'id'>>) => void
  removePlanned: (id: string) => void
  /**
   * Change la périodicité d'une dépense prévue. Ses cibles passent d'un montant par mois à un
   * montant par an (×12) ou l'inverse (÷12) : sa part mensuelle dans le budget ne bouge pas.
   */
  setPlannedPeriod: (id: string, period: 'monthly' | 'yearly') => void
  setProjection: (patch: Partial<Settings['projection']>) => void
  setOwnerNames: (names: string[]) => void
  /** Renomme un compte ou change son type ; un compte des premiers imports rejoint les réglages. */
  updateAccount: (account: Account, patch: Partial<Pick<Account, 'name' | 'type' | 'goal'>>) => void
  /** Ajoute les comptes découverts par un import. */
  addAccounts: (accounts: Account[]) => void
  /** Renvoie l'identifiant de l'objectif créé. */
  addGoal: (name: string, type: SavingsGoal['type']) => string
  updateGoal: (id: string, patch: Partial<Pick<SavingsGoal, 'name'>>) => void
  /** Ses comptes rejoignent le premier objectif de leur type ; ses cibles restent dans l'historique. */
  removeGoal: (id: string) => void
  setLivretFloor: (amount: number) => void
  /** Les montants datés de l'ancien mois de départ le suivent, s'ils ne dépassent aucune autre modification. */
  setStartMonth: (month: string) => void
  /** Étape du démarrage ; `undefined` le termine. */
  setOnboardingStep: (step: string | undefined) => void
  /** Crée un compte à la main : banque, type et nom, sans numéro. */
  addAccount: (account: Pick<Account, 'bank' | 'type' | 'name'>) => void
  /** Retire un compte sans opérations ; ses règles de compte partent avec lui. */
  removeAccount: (id: string) => void
  /** Modifie les cibles à partir du mois donné, sans toucher aux mois antérieurs. */
  setTargets: (from: string, change: (targets: Targets) => Targets) => void
}

const uid = () => crypto.randomUUID().slice(0, 8)
const without = (choices: Record<string, string>, targetId: string) =>
  Object.fromEntries(Object.entries(choices).filter(([, id]) => id !== targetId))
/** Une ligne prévue supprimée : ses règles continuent de classer dans leur catégorie, sans elle. */
const detached = (state: Pick<Settings, 'rules' | 'plannedLinks'>, id: string) => ({
  rules: state.rules.map((r) => {
    if (r.plannedId !== id) return r
    const { plannedId: _, ...rest } = r
    return rest
  }),
  plannedLinks: without(state.plannedLinks, id),
})
const withChoice = (choices: Record<string, string>, txId: string, id: string | null) => {
  const { [txId]: _, ...rest } = choices
  return id === null ? rest : { ...rest, [txId]: id }
}

export const useSettings = create<SettingsState>()((set) => ({
      ...DEFAULT_SETTINGS,
      saved: false,

      // Les classements manuels vivent dans Convex : affichage immédiat, puis écriture serveur.
      assign: (transactionId, categoryId, options) => {
        set(({ assignments }) => ({ assignments: withChoice(assignments, transactionId, categoryId) }))
        mutate(api.annotations.assign, { txId: transactionId, categoryId, fromAi: options?.fromAi })
          .catch(reportSyncError)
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
      addRule: (rule) => set(({ rules }) => ({ rules: [{ ...rule, id: uid() }, ...rules] })),
      updateRule: (id, patch) =>
        set(({ rules }) => ({ rules: rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) })),
      removeRule: (id) => set(({ rules }) => ({ rules: rules.filter((r) => r.id !== id) })),

      addCategory: (name) => {
        const id = uid()
        // « Divers », catégorie de repli, reste en fin de liste ; une catégorie créée rejoint son
        // enveloppe tant qu'on ne lui en choisit pas une autre.
        set((state) => ({
          categories: state.categories.toSpliced(
            state.categories.findIndex((c) => c.id === FALLBACK),
            0,
            { id, name, part: envelopeOf(FALLBACK, state) },
          ),
        }))
        return id
      },
      updateCategory: (id, patch) =>
        set(({ categories }) => ({
          categories: categories.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        })),
      removeCategory: (id) => {
        if (isRequiredCategory(id)) return
        mutate(api.annotations.clearChoices, { field: 'category', id }).catch(reportSyncError)
        set(({ categories, rules, assignments }) => ({
          categories: categories.filter((c) => c.id !== id),
          // Une règle qui rattache aussi à une dépense prévue garde ce rôle, en « Divers ».
          rules: rules.flatMap((r) =>
            r.categoryId !== id ? [r] : r.plannedId ? [{ ...r, categoryId: FALLBACK }] : [],
          ),
          assignments: without(assignments, id),
        }))
      },

      addDefaultCategory: (id) =>
        set((state) => {
          const order = DEFAULT_SETTINGS.categories.map((c) => c.id)
          const standard = DEFAULT_SETTINGS.categories.find((c) => c.id === id)
          if (!standard || state.categories.some((c) => c.id === id)) return {}
          const envelopes = envelopesOf(state)
          const category: Category = {
            ...standard,
            ...(standard.part !== undefined && {
              part: envelopes.some((e) => e.id === standard.part) ? standard.part : envelopeOf(FALLBACK, state),
            }),
          }
          // Devant la première catégorie standard qui la suit d'habitude.
          const after = state.categories.findIndex((c) => order.indexOf(c.id) > order.indexOf(id))
          return {
            categories: after === -1 ? [...state.categories, category] : state.categories.toSpliced(after, 0, category),
          }
        }),

      addEnvelope: (name) => {
        const id = uid()
        set((state) => ({ envelopes: [...envelopesOf(state), { id, name }] }))
        return id
      },
      renameEnvelope: (id, name) =>
        set((state) => ({ envelopes: envelopesOf(state).map((e) => (e.id === id ? { ...e, name } : e)) })),
      removeEnvelope: (id) =>
        set((state) => {
          const envelopes = envelopesOf(state).filter((e) => e.id !== id)
          if (envelopes.length === 0) return {}
          return {
            envelopes,
            categories: state.categories.map((c) => (c.part === id ? { ...c, part: envelopes[0].id } : c)),
          }
        }),
      addIncome: (name) => {
        const id = uid()
        set((state) => ({ incomes: [...incomesOf(state), { id, name }] }))
        return id
      },
      renameIncome: (id, name) =>
        set((state) => ({ incomes: incomesOf(state).map((i) => (i.id === id ? { ...i, name } : i)) })),
      removeIncome: (id) => {
        mutate(api.annotations.clearChoices, { field: 'planned', id }).catch(reportSyncError)
        set((state) => {
          const incomes = incomesOf(state).filter((i) => i.id !== id)
          return {
            incomes,
            referenceIncome: referenceIncomeOf({ incomes, referenceIncome: state.referenceIncome }),
            ...detached(state, id),
          }
        })
      },
      setReferenceIncome: (referenceIncome) => set({ referenceIncome }),

      addPlanned: (name) => {
        const id = uid()
        set(({ planned }) => ({ planned: [...planned, { id, name }] }))
        return id
      },
      updatePlanned: (id, patch) =>
        set(({ planned }) => ({ planned: planned.map((p) => (p.id === id ? { ...p, ...patch } : p)) })),
      removePlanned: (id) => {
        mutate(api.annotations.clearChoices, { field: 'planned', id }).catch(reportSyncError)
        set((state) => ({ planned: state.planned.filter((p) => p.id !== id), ...detached(state, id) }))
      },

      setPlannedPeriod: (id, period) =>
        set(({ planned, targetHistory }) => {
          const current = planned.find((p) => p.id === id)
          if (!current || (current.period ?? 'monthly') === period) return {}
          const convert = (amount: number) => (period === 'yearly' ? amount * 12 : Math.round(amount / 12))
          return {
            planned: planned.map((p) => (p.id === id ? { ...p, period } : p)),
            targetHistory: targetHistory.map((h) =>
              h.targets.planned[id] === undefined
                ? h
                : { ...h, targets: { ...h.targets, planned: { ...h.targets.planned, [id]: convert(h.targets.planned[id]) } } },
            ),
          }
        }),

      setTargets: (from, change) =>
        set((state) => {
          const targets = change(targetsFor(state, from))
          const history = state.targetHistory.filter((h) => h.from !== from)
          return {
            targetHistory: [...history, { from, targets }].sort((a, b) => a.from.localeCompare(b.from)),
          }
        }),

      setProjection: (patch) => set(({ projection }) => ({ projection: { ...projection, ...patch } })),
      setOwnerNames: (ownerNames) => set({ ownerNames }),
      updateAccount: (account, patch) =>
        set(({ accounts = [] }) => ({
          accounts: accounts.some((a) => a.id === account.id)
            ? accounts.map((a) => (a.id === account.id ? { ...a, ...patch } : a))
            : [...accounts, { ...account, ...patch }],
        })),
      addGoal: (name, type) => {
        const id = uid()
        set((state) => ({ savingsGoals: [...goalsOf(state), { id, name, type }] }))
        return id
      },
      updateGoal: (id, patch) =>
        set((state) => ({ savingsGoals: goalsOf(state).map((g) => (g.id === id ? { ...g, ...patch } : g)) })),
      removeGoal: (id) => {
        mutate(api.annotations.clearChoices, { field: 'planned', id }).catch(reportSyncError)
        set((state) => ({
          savingsGoals: goalsOf(state).filter((g) => g.id !== id),
          ...detached(state, id),
          accounts: state.accounts?.map((a) => {
            if (a.goal !== id) return a
            const { goal: _, ...rest } = a
            return rest
          }),
        }))
      },
      setLivretFloor: (livretFloor) => set({ livretFloor }),
      setStartMonth: (month) =>
        set(({ startMonth, targetHistory }) => {
          if (month === startMonth) return {}
          // Seulement sans autre modification datée entre les deux mois : l'ordre des cibles reste.
          const [lo, hi] = [startMonth, month].sort()
          const moved =
            targetHistory.some((h) => h.from === startMonth) &&
            !targetHistory.some((h) => h.from !== startMonth && h.from >= lo && h.from <= hi)
          return {
            startMonth: month,
            ...(moved && {
              targetHistory: targetHistory
                .map((h) => (h.from === startMonth ? { ...h, from: month } : h))
                .sort((a, b) => a.from.localeCompare(b.from)),
            }),
          }
        }),
      setOnboardingStep: (onboardingStep) => set({ onboardingStep }),
      addAccount: (account) =>
        set(({ accounts = [] }) => {
          const id = newAccountId(account, accounts.map((a) => a.id))
          return { accounts: [...accounts, { ...account, id }] }
        }),
      removeAccount: (id) =>
        set(({ accounts = [], rules, accountRules = [] }) => ({
          accounts: accounts.filter((a) => a.id !== id),
          rules: rules.filter((r) => r.id !== `account-${id}`),
          accountRules: accountRules.filter((a) => a !== id),
        })),
      addAccounts: (added) =>
        set(({ accounts = [] }) => ({
          accounts: [...accounts, ...added.filter((a) => !accounts.some((x) => x.id === a.id))],
        })),

}))

/** Les réglages synchronisés : tout sauf les choix faits sur les opérations, qui ont leur propre table. */
type SyncedSettings = StoredSettings

function syncedPart(state: Settings): SyncedSettings {
  const {
    startMonth,
    livretFloor,
    tranches,
    savingsGoals,
    categories,
    planned,
    rules,
    targetHistory,
    ownerNames,
    accounts,
    accountRules,
    envelopes,
    incomes,
    referenceIncome,
    onboardingStep,
    projection,
  } = state
  return {
    startMonth,
    livretFloor,
    tranches,
    savingsGoals,
    categories,
    planned,
    rules,
    targetHistory,
    ownerNames,
    accounts,
    accountRules,
    envelopes,
    incomes,
    referenceIncome,
    onboardingStep,
    projection,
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
  useSettings.setState(syncedPart(snapshot))
  for (const [txId, categoryId] of Object.entries(snapshot.assignments)) {
    if (assignments[txId] !== categoryId) useSettings.getState().assign(txId, categoryId)
  }
  for (const [txId, plannedId] of Object.entries(snapshot.plannedLinks)) {
    if (plannedLinks[txId] !== plannedId) useSettings.getState().linkPlanned(txId, plannedId)
  }
}

/** Supprime tout de suite et propose de revenir en arrière, plutôt que de demander confirmation. */
export function removeWithUndo(message: string, remove: () => void): void {
  const snapshot = snapshotSettings()
  remove()
  toastUndo(message, () => restoreSettings(snapshot))
}

// Synchronisation avec Convex. Une modification locale est envoyée après un court délai
// (un curseur en produit des dizaines) ; tant qu'un envoi est en attente ou en cours, ce
// qui arrive du serveur est mis de côté pour ne pas écraser la saisie.
const PUSH_DELAY_MS = 400
let applyingRemote = false
let pushTimer: ReturnType<typeof setTimeout> | undefined
let pushing = false
let latestRemote: SavedSettings | null = null

/**
 * Remise au propre des réglages reçus : format courant (`normalizeSettings`), identifiants de
 * règles en double (d'anciens réglages en contiennent).
 */
function cleaned(settings: SavedSettings): SyncedSettings {
  return withUniqueRuleIds(normalizeSettings(settings))
}

function withUniqueRuleIds(settings: SyncedSettings): SyncedSettings {
  const seen = new Map<string, number>()
  let changed = false
  const rules = settings.rules.map((rule) => {
    const count = seen.get(rule.id) ?? 0
    seen.set(rule.id, count + 1)
    if (count === 0) return rule
    changed = true
    return { ...rule, id: `${rule.id}-${count + 1}` }
  })
  return changed ? { ...settings, rules } : settings
}

function applyLatestRemote(): void {
  const remote = latestRemote ?? syncedPart(DEFAULT_SETTINGS)
  const next = cleaned(remote)
  applyingRemote = true
  useSettings.setState({ ...next, saved: latestRemote !== null })
  applyingRemote = false
  // Des réglages enregistrés remis au propre sont réenregistrés tels quels, une fois.
  if (latestRemote && next !== remote) schedulePush()
}

/** Reçoit les réglages du serveur ; `null` signifie qu'aucun n'a encore été enregistré. */
export function receiveRemoteSettings(remote: SavedSettings | null): void {
  latestRemote = remote
  if (pushTimer === undefined && !pushing) applyLatestRemote()
}

async function push(): Promise<void> {
  pushTimer = undefined
  pushing = true
  try {
    // L'aller-retour JSON retire les champs `undefined`, que Convex n'accepte pas dans un tableau.
    const settings = JSON.parse(JSON.stringify(syncedPart(useSettings.getState()))) as SyncedSettings
    await mutate(api.settings.save, { settings })
    // Le serveur contient désormais exactement ceci, même si la requête ne l'a pas encore renvoyé.
    latestRemote = settings
  } catch (error) {
    reportSyncError(error)
  } finally {
    pushing = false
    // Rien de nouveau entre-temps : on se réaligne sur le serveur.
    if (pushTimer === undefined) applyLatestRemote()
  }
}

useSettings.subscribe((state, previous) => {
  if (applyingRemote) return
  const before = syncedPart(previous)
  const after = syncedPart(state)
  const changed = (Object.keys(after) as (keyof SyncedSettings)[]).some((key) => after[key] !== before[key])
  if (changed) schedulePush()
})

function schedulePush(): void {
  clearTimeout(pushTimer)
  pushTimer = setTimeout(() => void push(), PUSH_DELAY_MS)
}

/**
 * Donne leur règle aux comptes d'épargne et de placement qui n'en ont jamais reçu, y compris ceux
 * des premiers imports, connus par leurs opérations (`withAccountRules`). À appeler une fois les
 * réglages du serveur reçus.
 */
export function ensureAccountRules(transactions: readonly Transaction[]): void {
  const state = useSettings.getState()
  const next = withAccountRules(state, knownAccounts(state.accounts, transactions))
  if (next) useSettings.setState(next)
}
