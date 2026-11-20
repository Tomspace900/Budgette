import { ConvexError, v } from 'convex/values'
import {
  buildClassifyPrompt,
  CLASSIFY_SCHEMA,
  classificationCandidates,
  classifySystem,
  classificationOrder,
  dropRareNewCategories,
  NO_ANSWER,
  type LabelHistory,
  labelHistory,
  parseClassification,
  type Suggestion,
} from '../src/domain/ai/classify'
import { buildChatContext, type ChatContext } from '../src/domain/ai/context'
import { checkModel, generateJson } from '../src/domain/ai/gemini'
import { oneSourcePerAccount } from '../src/domain/enableBanking'
import { withNaming } from '../src/domain/labels'
import { reconcile } from '../src/domain/reconcile'
import { withSalaries } from '../src/domain/salary'
import {
  DEFAULT_SETTINGS,
  fallbackCategory,
  merchantKey,
  normalizeSettings,
  type Settings,
  withAccountRules,
} from '../src/domain/settings'
import type { Transaction } from '../src/domain/types'
import type { Id } from './_generated/dataModel'
import { api, internal } from './_generated/api'
import { action, internalQuery, query, type QueryCtx } from './_generated/server'
import { toDomain } from './flows'
import { ownerId, requireOwner } from './lib'
import { settingsDoc } from './settings'

/** Opérations par lot de classification : assez peu pour une réponse JSON fiable. */
const BATCH_SIZE = 40

/**
 * Modèles utilisés ; chacun se remplace par une variable d'environnement du déploiement. La
 * discussion prend Hydrogen, rapide en réponse ; le classement et le nommage, qui tournent en fond
 * par lots et veulent une température nulle (Hydrogen la fige à 1), restent sur Flash. Le petit
 * modèle ne sert que de secours quand la discussion est saturée.
 */
export function models(): { chat: string; classify: string; fallback: string } {
  return {
    chat: process.env.GEMINI_CHAT_MODEL || 'gemini-4-hydrogen',
    classify: process.env.GEMINI_CLASSIFY_MODEL || 'gemini-3.8-flash',
    fallback: process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite',
  }
}

/** Réflexion du copilote : « high » par défaut, la justesse des chiffres passant avant la vitesse. */
export function chatThinking(): 'low' | 'medium' | 'high' {
  const level = process.env.GEMINI_CHAT_THINKING
  return level === 'low' || level === 'medium' ? level : 'high'
}

/** La clé ne quitte jamais le serveur : elle vit dans la variable `GEMINI_API_KEY`. */
export function apiKey(): string {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new ConvexError("Gemini n'est pas configuré : la variable GEMINI_API_KEY manque.")
  return key
}

/** État de la configuration Gemini, pour l'écran Copilote. La clé elle-même n'est jamais renvoyée. */
export const status = query({
  args: {},
  returns: v.object({ configured: v.boolean(), chatModel: v.string(), classifyModel: v.string() }),
  handler: async (ctx) => {
    await requireOwner(ctx)
    const { chat, classify } = models()
    return { configured: Boolean(process.env.GEMINI_API_KEY), chatModel: chat, classifyModel: classify }
  },
})

export interface Snapshot {
  transactions: Transaction[]
  settings: Settings
  exceptionalIds: string[]
  /** Opérations que Gemini a déjà regardées pour les nommer. */
  lookedIds: string[]
}

/** Tout ce dont l'IA a besoin, lu côté serveur : le navigateur ne fournit aucune donnée. */
export async function snapshot(ctx: QueryCtx, owner?: Id<'users'>): Promise<Snapshot | null> {
  const userId = owner ?? (await ownerId(ctx))
  if (!userId) return null
  const [docs, annotations, saved] = await Promise.all([
    ctx.db.query('transactions').withIndex('by_user_txId', (q) => q.eq('userId', userId)).collect(),
    ctx.db.query('annotations').withIndex('by_user_txId', (q) => q.eq('userId', userId)).collect(),
    settingsDoc(ctx, userId),
  ])
  // Comme dans le navigateur, avant même que les réglages remis au propre soient réenregistrés.
  const stored = saved ? normalizeSettings((({ _id, _creationTime, userId: _owner, ...rest }) => rest)(saved)) : DEFAULT_SETTINGS
  const domain = docs.map(toDomain)
  const settings: Settings = {
    ...stored,
    ...withAccountRules(stored),
    assignments: Object.fromEntries(annotations.flatMap((a) => (a.assignment ? [[a.txId, a.assignment]] : []))),
    plannedLinks: Object.fromEntries(
      annotations.flatMap((a) => (a.planned !== undefined ? [[a.txId, a.planned]] : [])),
    ),
    smoothing: Object.fromEntries(
      annotations.flatMap((a) => (a.smoothMonths !== undefined ? [[a.txId, a.smoothMonths]] : [])),
    ),
  }
  const naming = new Map(
    annotations.flatMap((a) => (a.label || a.description ? [[a.txId, { label: a.label, description: a.description }] as const] : [])),
  )
  return {
    transactions: withNaming(withSalaries(reconcile(oneSourcePerAccount(domain, stored.accounts ?? []), stored.ownerNames ?? [], stored.accounts ?? []), settings), naming),
    settings,
    exceptionalIds: annotations.filter((a) => a.exceptional).map((a) => a.txId),
    lookedIds: annotations.filter((a) => a.named).map((a) => a.txId),
  }
}

export const classifyInput = internalQuery({
  args: { month: v.string() },
  handler: async (ctx, { month }) => {
    const data = await snapshot(ctx)
    if (!data) return null
    const candidates = classificationCandidates(data.transactions, month, data.settings)
    // Les libellés ne peuvent pas servir de noms de champ (ASCII seulement) : l'historique voyage en paires.
    const history = Object.entries(labelHistory(data.transactions, candidates, data.settings)).map(
      ([label, counts]): [string, [string, number][]] => [label, Object.entries(counts)],
    )
    return { settings: withoutChoices(data.settings), candidates, history }
  },
})

/**
 * Réglages sans les choix posés sur les opérations, indexés par identifiant d'opération : ces
 * identifiants portent le libellé brut, et Convex n'accepte que l'ASCII dans les noms de champ.
 * Les opérations à classer n'en ont pas besoin : aucun choix ne les classe.
 */
function withoutChoices(settings: Settings): Settings {
  return { ...settings, assignments: {}, plannedLinks: {}, smoothing: {} }
}

/** Consigne du copilote : état et opérations du mois, calculés à partir des données du serveur. */
export const chatContext = internalQuery({
  args: { month: v.string(), today: v.string() },
  handler: async (ctx, { month, today }): Promise<ChatContext | null> => {
    const data = await snapshot(ctx)
    if (!data) return null
    return buildChatContext(data.transactions, month, data.settings, new Set(data.exceptionalIds), today)
  },
})

/**
 * Soumet à Gemini les opérations du mois restées en repli et renvoie un avis par opération, y
 * compris celles qu'il laisse en place.
 */
export const classify = action({
  args: { month: v.string(), allowNewCategories: v.boolean() },
  returns: v.object({
    suggestions: v.array(
      v.object({
        transactionId: v.string(),
        categoryId: v.union(v.string(), v.null()),
        newCategory: v.optional(v.string()),
        plannedId: v.optional(v.string()),
        label: v.optional(v.string()),
        description: v.optional(v.string()),
        confidence: v.optional(v.union(v.literal(0), v.literal(1), v.literal(2), v.literal(3))),
        smoothing: v.optional(v.number()),
        exceptional: v.optional(v.boolean()),
        reason: v.string(),
      }),
    ),
  }),
  handler: async (ctx, { month, allowNewCategories }): Promise<{ suggestions: Suggestion[] }> => {
    const input: { settings: Settings; candidates: Transaction[]; history: [string, [string, number][]][] } | null = await ctx.runQuery(
      internal.ai.classifyInput,
      { month },
    )
    if (!input) throw new ConvexError('Accès refusé.')
    const { settings } = input
    const history: LabelHistory = Object.fromEntries(input.history.map(([label, counts]) => [label, Object.fromEntries(counts)]))
    const candidates = classificationOrder(input.candidates)
    if (candidates.length === 0) return { suggestions: [] }

    const config = { apiKey: apiKey(), model: models().classify }
    const found: Suggestion[] = []
    for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
      const batch = candidates.slice(i, i + BATCH_SIZE)
      const ask = async (list: Transaction[]) => {
        const raw = await generateJson<unknown>(config, {
          system: classifySystem(allowNewCategories),
          prompt: buildClassifyPrompt(list, settings, history),
          schema: CLASSIFY_SCHEMA,
        }).catch((error: unknown) => {
          throw new ConvexError(error instanceof Error ? error.message : String(error))
        })
        return parseClassification(raw, list, settings, allowNewCategories)
      }
      const answers = await ask(batch)
      // Les opérations oubliées sont redemandées une fois, à part.
      const forgotten = batch.filter((_, k) => answers[k].reason === NO_ANSWER)
      if (forgotten.length > 0) {
        const again = new Map((await ask(forgotten)).map((s) => [s.transactionId, s]))
        found.push(...answers.map((s) => again.get(s.transactionId) ?? s))
      } else found.push(...answers)
    }
    const merchant = new Map(candidates.map((t) => [t.id, merchantKey(t.label)]))
    const byId = new Map(candidates.map((t) => [t.id, t]))
    return {
      suggestions: dropRareNewCategories(
        found,
        (id) => merchant.get(id)!,
        (id) => fallbackCategory(byId.get(id)!, settings),
      ),
    }
  },
})

/** Vérifie que la clé donne accès aux modèles. */
export const test = action({
  args: {},
  returns: v.object({ ok: v.boolean(), message: v.string() }),
  handler: async (ctx): Promise<{ ok: boolean; message: string }> => {
    const allowed: { configured: boolean } = await ctx.runQuery(api.ai.status, {})
    if (!allowed.configured) return { ok: false, message: 'La variable GEMINI_API_KEY manque sur le déploiement.' }
    try {
      for (const model of new Set(Object.values(models()))) await checkModel({ apiKey: apiKey(), model })
      return { ok: true, message: 'Clé valide, les modèles répondent.' }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  },
})
