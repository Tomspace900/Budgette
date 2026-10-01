import { create } from 'zustand'
import {
  type Category,
  DEFAULT_SETTINGS,
  FALLBACK,
  merchantKey,
  type Line,
  type Rule,
  type Settings,
  type Targets,
  targetsFor,
} from '@/domain/settings'
import { mutate, reportSyncError } from '@/lib/convex'
import { toastUndo } from './toast'
import { api } from '../../convex/_generated/api'

interface SettingsState extends Settings {
  /** Classe une opération à la main (poste ou catégorie) ; `null` rend la main aux règles. */
  assign: (transactionId: string, targetId: string | null, options?: { fromAi?: boolean }) => void
  addRule: (rule: Omit<Rule, 'id'>) => void
  updateRule: (id: string, patch: Partial<Rule>) => void
  removeRule: (id: string) => void
  /** Renvoie l'identifiant de la catégorie créée. */
  addCategory: (name: string) => string
  updateCategory: (id: string, patch: Partial<Pick<Category, 'name' | 'icon' | 'color'>>) => void
  removeCategory: (id: string) => void
  /** Renvoie l'identifiant de la dépense prévue créée. */
  addLine: (name: string, categoryId: string) => string
  updateLine: (id: string, patch: Partial<Omit<Line, 'id'>>) => void
  removeLine: (id: string) => void
  setProjection: (patch: Partial<Settings['projection']>) => void
  /** Modifie les cibles à partir du mois donné, sans toucher aux mois antérieurs. */
  setTargets: (from: string, change: (targets: Targets) => Targets) => void
}

const uid = () => crypto.randomUUID().slice(0, 8)
const without = (assignments: Record<string, string>, targetId: string) =>
  Object.fromEntries(Object.entries(assignments).filter(([, id]) => id !== targetId))

export const useSettings = create<SettingsState>()((set) => ({
      ...DEFAULT_SETTINGS,

      // Les classements manuels vivent dans Convex : affichage immédiat, puis écriture serveur.
      assign: (transactionId, targetId, options) => {
        set(({ assignments }) => {
          const { [transactionId]: _, ...rest } = assignments
          return { assignments: targetId === null ? rest : { ...rest, [transactionId]: targetId } }
        })
        mutate(api.annotations.assign, { txId: transactionId, targetId, fromAi: options?.fromAi })
          .catch(reportSyncError)
      },

      // Une règle créée par l'utilisateur passe devant les règles existantes.
      addRule: (rule) => set(({ rules }) => ({ rules: [{ ...rule, id: uid() }, ...rules] })),
      updateRule: (id, patch) =>
        set(({ rules }) => ({ rules: rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) })),
      removeRule: (id) => set(({ rules }) => ({ rules: rules.filter((r) => r.id !== id) })),

      addCategory: (name) => {
        const id = uid()
        // « Divers », catégorie de repli, reste en fin de liste.
        set(({ categories }) => ({
          categories: categories.toSpliced(
            categories.findIndex((c) => c.id === FALLBACK),
            0,
            { id, name },
          ),
        }))
        return id
      },
      updateCategory: (id, patch) =>
        set(({ categories }) => ({
          categories: categories.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        })),
      removeCategory: (id) => {
        mutate(api.annotations.clearAssignments, { targetId: id }).catch(reportSyncError)
        set(({ categories, lines, rules, assignments }) => ({
          categories: categories.filter((c) => c.id !== id || c.builtin),
          // Les postes de la catégorie supprimée retombent dans « Divers ».
          lines: lines.map((l) => (l.categoryId === id ? { ...l, categoryId: FALLBACK } : l)),
          rules: rules.filter((r) => r.categoryId !== id),
          assignments: without(assignments, id),
        }))
      },

      addLine: (name, categoryId) => {
        const id = uid()
        set(({ lines }) => ({ lines: [...lines, { id, name, categoryId }] }))
        return id
      },
      updateLine: (id, patch) =>
        set(({ lines }) => ({ lines: lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) })),
      removeLine: (id) => {
        mutate(api.annotations.clearAssignments, { targetId: id }).catch(reportSyncError)
        set(({ lines, rules, assignments }) => ({
          lines: lines.filter((l) => l.id !== id),
          rules: rules.filter((r) => r.lineId !== id),
          assignments: without(assignments, id),
        }))
      },

      setTargets: (from, change) =>
        set((state) => {
          const targets = change(targetsFor(state, from))
          const history = state.targetHistory.filter((h) => h.from !== from)
          return {
            targetHistory: [...history, { from, targets }].sort((a, b) => a.from.localeCompare(b.from)),
          }
        }),

      setProjection: (patch) => set(({ projection }) => ({ projection: { ...projection, ...patch } })),

}))

/** Les réglages synchronisés : tout sauf les classements manuels, qui ont leur propre table. */
type SyncedSettings = Omit<Settings, 'assignments'>

function syncedPart(state: Settings): SyncedSettings {
  const { startMonth, livretFloor, tranches, categories, lines, rules, targetHistory, projection } = state
  return { startMonth, livretFloor, tranches, categories, lines, rules, targetHistory, projection }
}

/** État des réglages à un instant donné, pour pouvoir défaire une suppression. */
export function snapshotSettings(): Settings {
  const state = useSettings.getState()
  return { ...syncedPart(state), assignments: state.assignments }
}

/**
 * Remet les réglages d'un instantané. Les classements manuels effacés entre-temps sont
 * réécrits un par un ; ceux venus de Gemini reviennent comme des classements manuels.
 */
export function restoreSettings(snapshot: Settings): void {
  const { assignments } = useSettings.getState()
  useSettings.setState(syncedPart(snapshot))
  for (const [txId, targetId] of Object.entries(snapshot.assignments)) {
    if (assignments[txId] !== targetId) useSettings.getState().assign(txId, targetId)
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
let latestRemote: SyncedSettings | null = null

/** D'anciens réglages peuvent contenir deux règles de même identifiant : on les distingue. */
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
  applyingRemote = true
  useSettings.setState(withUniqueRuleIds(latestRemote ?? syncedPart(DEFAULT_SETTINGS)))
  applyingRemote = false
}

/** Reçoit les réglages du serveur ; `null` signifie qu'aucun n'a encore été enregistré. */
export function receiveRemoteSettings(remote: SyncedSettings | null): void {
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
  if (!changed) return
  clearTimeout(pushTimer)
  pushTimer = setTimeout(() => void push(), PUSH_DELAY_MS)
})

/**
 * Mémorise le classement validé d'un marchand : une règle « marchand exact », visible et
 * supprimable dans Réglages, remplace celle qu'il avait déjà. « Divers » se mémorise aussi :
 * c'est une décision, et l'opération ne doit plus apparaître « à classer ».
 */
export function rememberMerchant(label: string, categoryId: string) {
  if (!label.trim()) return
  const state = useSettings.getState()
  const existing = state.rules.find((r) => r.merchant !== undefined && merchantKey(r.merchant) === merchantKey(label))
  if (existing) state.updateRule(existing.id, { categoryId, lineId: undefined })
  else state.addRule({ merchant: label.trim(), categoryId })
}
