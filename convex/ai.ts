import { ConvexError, v } from 'convex/values'
import {
  buildClassifyPrompt,
  CLASSIFY_SCHEMA,
  classificationCandidates,
  classifySystem,
  classificationOrder,
  dropRareNewCategories,
  type LabelHistory,
  labelHistory,
  parseClassification,
  type Suggestion,
} from '../src/domain/ai/classify'
import { buildChatContext, type ChatContext } from '../src/domain/ai/context'
import { buildNamingPrompt, NAMING_SCHEMA, NAMING_SYSTEM, namingCandidates, type NamingSuggestion, parseNaming } from '../src/domain/ai/naming'
import { checkModel, generateJson } from '../src/domain/ai/gemini'
import { withNaming } from '../src/domain/labels'
import { reconcile } from '../src/domain/reconcile'
import { withSalaries } from '../src/domain/salary'
import { knownAccounts } from '../src/domain/accounts'
import {
  DEFAULT_SETTINGS,
  fallbackCategory,
  merchantKey,
  normalizeSettings,
  type Settings,
  withAccountRules,
} from '../src/domain/settings'
import type { Transaction } from '../src/domain/types'
import { api, internal } from './_generated/api'
import { action, internalQuery, query, type QueryCtx } from './_generated/server'
import { toDomain } from './flows'
import { ownerId, requireOwner } from './lib'
import { settingsDoc } from './settings'

/** Opérations par lot de classification : assez peu pour une réponse JSON fiable. */
const BATCH_SIZE = 60

/**
 * Modèles utilisés ; chacun se remplace par une variable d'environnement du déploiement. Le
 * classement reconnaît des marchands parfois obscurs : il prend le même modèle que la discussion,
 * le petit modèle ne servant que de secours quand celui-ci est saturé.
 */
export function models(): { chat: string; classify: string; fallback: string } {
  const chat = process.env.GEMINI_CHAT_MODEL || 'gemini-3.8-flash'
  return {
    chat,
    classify: process.env.GEMINI_CLASSIFY_MODEL || chat,
    fallback: process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite',
  }
}

/** Réflexion du copilote : « high » par défaut, la justesse des chiffres passant avant la vitesse. */
export function chatThinking(): 'minimal' | 'low' | 'medium' | 'high' {
  const level = process.env.GEMINI_CHAT_THINKING
  return level === 'minimal' || level === 'low' || level === 'medium' ? level : 'high'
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

interface Snapshot {
  transactions: Transaction[]
  settings: Settings
  exceptionalIds: string[]
}

/** Tout ce dont l'IA a besoin, lu côté serveur : le navigateur ne fournit aucune donnée. */
async function snapshot(ctx: QueryCtx): Promise<Snapshot | null> {
  const userId = await ownerId(ctx)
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
    ...withAccountRules(stored, knownAccounts(stored.accounts, domain)),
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
    transactions: withNaming(withSalaries(reconcile(domain, stored.ownerNames ?? [], stored.accounts ?? []), settings), naming),
    settings,
    exceptionalIds: annotations.filter((a) => a.exceptional).map((a) => a.txId),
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

export const nameInput = internalQuery({
  args: { month: v.string() },
  handler: async (ctx, { month }) => {
    const data = await snapshot(ctx)
    if (!data) return null
    // Les demandes sont écrites ici, avec les réglages complets, qui ne quittent pas la requête.
    const candidates = classificationOrder(namingCandidates(data.transactions, month, data.settings))
    const exceptional = new Set(data.exceptionalIds)
    const batches = []
    for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
      const batch = candidates.slice(i, i + BATCH_SIZE)
      batches.push({ candidates: batch, prompt: buildNamingPrompt(batch, data.settings, exceptional) })
    }
    return batches
  },
})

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
      const raw = await generateJson<unknown>(config, {
        system: classifySystem(allowNewCategories),
        prompt: buildClassifyPrompt(batch, settings, history),
        schema: CLASSIFY_SCHEMA,
      }).catch((error: unknown) => {
        throw new ConvexError(error instanceof Error ? error.message : String(error))
      })
      found.push(...parseClassification(raw, batch, settings, allowNewCategories))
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

/**
 * Fait nommer et décrire par Gemini les opérations déjà classées du mois qui n'ont encore ni
 * libellé choisi ni description ; rien n'est enregistré ici.
 */
export const name = action({
  args: { month: v.string() },
  returns: v.object({
    suggestions: v.array(
      v.object({ transactionId: v.string(), label: v.optional(v.string()), description: v.optional(v.string()) }),
    ),
  }),
  handler: async (ctx, { month }): Promise<{ suggestions: NamingSuggestion[] }> => {
    const batches: { candidates: Transaction[]; prompt: string }[] | null = await ctx.runQuery(internal.ai.nameInput, { month })
    if (!batches) throw new ConvexError('Accès refusé.')
    const config = { apiKey: apiKey(), model: models().classify }
    const suggestions: NamingSuggestion[] = []
    for (const { candidates, prompt } of batches) {
      const raw = await generateJson<unknown>(config, { system: NAMING_SYSTEM, prompt, schema: NAMING_SCHEMA }).catch(
        (error: unknown) => {
          throw new ConvexError(error instanceof Error ? error.message : String(error))
        },
      )
      suggestions.push(...parseNaming(raw, candidates))
    }
    return { suggestions }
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
