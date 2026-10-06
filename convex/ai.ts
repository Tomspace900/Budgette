import { ConvexError, v } from 'convex/values'
import {
  buildClassifyPrompt,
  CLASSIFY_SCHEMA,
  classificationCandidates,
  classifySystem,
  classificationOrder,
  dropRareNewCategories,
  type ManualExample,
  manualExamples,
  parseClassification,
  type RuleSuggestion,
  type Suggestion,
} from '../src/domain/ai/classify'
import { buildChatContext, type ChatContext } from '../src/domain/ai/context'
import { checkModel, generateJson } from '../src/domain/ai/gemini'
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
  return {
    transactions: withSalaries(reconcile(domain, stored.ownerNames ?? [], stored.accounts ?? []), settings),
    settings,
    exceptionalIds: annotations.filter((a) => a.exceptional).map((a) => a.txId),
  }
}

export const classifyInput = internalQuery({
  args: { month: v.string() },
  handler: async (ctx, { month }) => {
    const data = await snapshot(ctx)
    if (!data) return null
    return {
      settings: data.settings,
      candidates: classificationCandidates(data.transactions, month, data.settings),
      manual: manualExamples(data.transactions, data.settings),
    }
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

const target = {
  categoryId: v.union(v.string(), v.null()),
  newCategory: v.optional(v.string()),
  plannedId: v.optional(v.string()),
  reason: v.string(),
}

/**
 * Soumet à Gemini les opérations du mois restées en repli : un avis par opération, y compris
 * celles qu'il laisse en place, et les règles qu'il propose (vérifiées ensuite par l'appli).
 */
export const classify = action({
  args: { month: v.string(), allowNewCategories: v.boolean() },
  returns: v.object({
    suggestions: v.array(v.object({ transactionId: v.string(), ...target })),
    rules: v.array(
      v.object({
        condition: v.object({ contains: v.optional(v.string()), merchant: v.optional(v.string()), amount: v.optional(v.number()) }),
        ...target,
      }),
    ),
  }),
  handler: async (ctx, { month, allowNewCategories }): Promise<{ suggestions: Suggestion[]; rules: RuleSuggestion[] }> => {
    const input: { settings: Settings; candidates: Transaction[]; manual: ManualExample[] } | null = await ctx.runQuery(
      internal.ai.classifyInput,
      { month },
    )
    if (!input) throw new ConvexError('Accès refusé.')
    const { settings, manual } = input
    const candidates = classificationOrder(input.candidates)
    if (candidates.length === 0) return { suggestions: [], rules: [] }

    const config = { apiKey: apiKey(), model: models().classify }
    const suggestions: Suggestion[] = []
    const rules: RuleSuggestion[] = []
    for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
      const batch = candidates.slice(i, i + BATCH_SIZE)
      const raw = await generateJson<unknown>(config, {
        system: classifySystem(allowNewCategories),
        prompt: buildClassifyPrompt(batch, settings, manual),
        schema: CLASSIFY_SCHEMA,
      }).catch((error: unknown) => {
        throw new ConvexError(error instanceof Error ? error.message : String(error))
      })
      const parsed = parseClassification(raw, batch, settings, allowNewCategories)
      suggestions.push(...parsed.suggestions)
      rules.push(...parsed.rules)
    }
    const merchant = new Map(candidates.map((t) => [t.id, merchantKey(t.label)]))
    const byId = new Map(candidates.map((t) => [t.id, t]))
    return {
      suggestions: dropRareNewCategories(
        suggestions,
        (id) => merchant.get(id)!,
        (id) => fallbackCategory(byId.get(id)!, settings),
      ),
      rules,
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
