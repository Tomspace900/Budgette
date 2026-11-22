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
import { buildChatContext, type ChatContext, HISTORY_MONTHS } from '../src/domain/ai/context'
import { smoothingOf } from '../src/domain/budget'
import { shiftMonth } from '../src/domain/budgetMonth'
import { DEFAULT_SETTINGS, fallbackCategory, merchantKey, type Settings } from '../src/domain/settings'
import type { Transaction } from '../src/domain/types'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { action, internalQuery, query } from './_generated/server'
import { logAiCall } from './aiLogs'
import { applyNaming, buildSettingsFrom, loadAnnotationsFor, toDomain } from './flows'
import { ownerId, requireOwner } from './lib'
import {
  createLlmAdapter,
  missingApiKeyMessage,
  resolveLlmConfig,
  resolveLlmConfigForModel,
  resolveLlmStatus,
  resolveModels,
} from './llm'
import { aiProvider } from './schema'
import { loadStoredSettings } from './settings'

/** Opérations par lot de classification : assez peu pour une réponse JSON fiable. */
const BATCH_SIZE = 40

/** État de la configuration IA, pour l'écran Réglages / Copilote. La clé elle-même n'est jamais renvoyée. */
export const status = query({
  args: {},
  returns: v.object({
    provider: aiProvider,
    configured: v.boolean(),
    chatModel: v.string(),
    classifyModel: v.string(),
  }),
  handler: async (ctx) => {
    await requireOwner(ctx)
    return resolveLlmStatus()
  },
})

/** Identifiant du propriétaire connecté, pour les actions qui doivent vérifier l'accès et journaliser. */
export const owner = internalQuery({
  args: {},
  handler: async (ctx) => requireOwner(ctx),
})

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  return (ty - fy) * 12 + (tm - fm)
}

/** Données pour classer un mois : opérations du mois + historique des 12 derniers mois pour les marchands. */
export const classifyInput = internalQuery({
  args: { month: v.string() },
  handler: async (ctx, { month }) => {
    const userId = await ownerId(ctx)
    if (!userId) return null
    const [monthDocs, saved] = await Promise.all([
      ctx.db
        .query('transactions')
        .withIndex('by_user_month', (q) => q.eq('userId', userId).eq('superseded', false).eq('budgetMonth', month))
        .collect(),
      loadStoredSettings(ctx, userId),
    ])
    const monthAnns = await loadAnnotationsFor(ctx, userId, monthDocs.map((d) => d.txId))
    const { settings } = buildSettingsFrom(saved, monthAnns)
    const monthTxs = applyNaming(monthDocs.map(toDomain), monthAnns)
    const candidates = classificationCandidates(monthTxs, month, settings)

    if (candidates.length === 0) {
      return { userId, settings: withoutChoices(settings), candidates: [], history: [] as [string, [string, number][]][] }
    }

    // Historique récent (12 mois) pour les marchands déjà classés.
    const historyStart = shiftMonth(month, -11)
    const historyDocs = await ctx.db
      .query('transactions')
      .withIndex('by_user_month', (q) =>
        q.eq('userId', userId).eq('superseded', false).gte('budgetMonth', historyStart).lte('budgetMonth', month),
      )
      .collect()
    const historyAnns = await loadAnnotationsFor(ctx, userId, historyDocs.map((d) => d.txId))
    const { settings: historySettings } = buildSettingsFrom(saved, historyAnns)
    const historyTxs = applyNaming(historyDocs.map(toDomain), historyAnns)

    // Les libellés ne peuvent pas servir de noms de champ (ASCII seulement) : l'historique voyage en paires.
    const history = Object.entries(labelHistory(historyTxs, candidates, historySettings)).map(
      ([label, counts]): [string, [string, number][]] => [label, Object.entries(counts)],
    )
    return { userId, settings: withoutChoices(settings), candidates, history }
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

/** Consigne du copilote : 12 derniers mois (+ lissées / annuelles actives), lus par index. */
export const chatContext = internalQuery({
  args: { month: v.string(), today: v.string() },
  handler: async (ctx, { month, today }): Promise<{ userId: Id<'users'>; context: ChatContext } | null> => {
    const userId = await ownerId(ctx)
    if (!userId) return null

    const last = [month, today.slice(0, 7)].sort().at(-1)!
    const first = shiftMonth(last, 1 - HISTORY_MONTHS)
    const yearStart = `${month.slice(0, 4)}-01`
    const windowStart = first < yearStart ? first : yearStart

    const [windowDocs, smoothedAnns, saved] = await Promise.all([
      ctx.db
        .query('transactions')
        .withIndex('by_user_month', (q) =>
          q.eq('userId', userId).eq('superseded', false).gte('budgetMonth', windowStart).lte('budgetMonth', last),
        )
        .collect(),
      ctx.db
        .query('annotations')
        .withIndex('by_user_smoothed', (q) => q.eq('userId', userId).gt('smoothMonths', 0))
        .collect(),
      loadStoredSettings(ctx, userId),
    ])

    const stored = saved ?? DEFAULT_SETTINGS
    const txById = new Map<string, Doc<'transactions'>>(windowDocs.map((d) => [d.txId, d]))

    // Lissées antérieures encore actives dans la fenêtre.
    for (const ann of smoothedAnns) {
      if (ann.smoothMonths === undefined || ann.exceptional || txById.has(ann.txId)) continue
      const doc = await ctx.db
        .query('transactions')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', ann.txId))
        .unique()
      if (doc && !doc.superseded && doc.budgetMonth < windowStart && monthsBetween(doc.budgetMonth, last) < ann.smoothMonths) {
        txById.set(doc.txId, doc)
      }
    }

    // Dépenses prévues annuelles des 11 mois précédant `windowStart`.
    if (stored.planned.some((p) => p.period === 'yearly')) {
      const lookbackStart = shiftMonth(windowStart, -11)
      const prevDocs = await ctx.db
        .query('transactions')
        .withIndex('by_user_month', (q) =>
          q.eq('userId', userId).eq('superseded', false).gte('budgetMonth', lookbackStart).lt('budgetMonth', windowStart),
        )
        .collect()
      const prevAnns = await loadAnnotationsFor(ctx, userId, prevDocs.map((d) => d.txId))
      const { settings: prevSettings, exceptionalIds: prevExc } = buildSettingsFrom(saved, prevAnns)
      for (const doc of prevDocs) {
        if (txById.has(doc.txId) || prevExc.has(doc.txId)) continue
        if (smoothingOf(toDomain(doc), prevSettings) !== undefined) txById.set(doc.txId, doc)
      }
    }

    const annotations = await loadAnnotationsFor(ctx, userId, txById.keys())
    const { settings, exceptionalIds } = buildSettingsFrom(saved, annotations)
    const transactions = applyNaming([...txById.values()].map(toDomain), annotations)
    return { userId, context: buildChatContext(transactions, month, settings, exceptionalIds, today) }
  },
})

/**
 * Soumet au modèle les opérations du mois restées en repli et renvoie un avis par opération, y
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
    const input: {
      userId: Id<'users'>
      settings: Settings
      candidates: Transaction[]
      history: [string, [string, number][]][]
    } | null = await ctx.runQuery(internal.ai.classifyInput, { month })
    if (!input) throw new ConvexError('Accès refusé.')
    const { userId, settings } = input
    const history: LabelHistory = Object.fromEntries(input.history.map(([label, counts]) => [label, Object.fromEntries(counts)]))
    const candidates = classificationOrder(input.candidates)
    if (candidates.length === 0) return { suggestions: [] }

    let config
    try {
      config = resolveLlmConfig('classify')
    } catch (error) {
      throw new ConvexError(error instanceof Error ? error.message : String(error))
    }
    const adapter = createLlmAdapter(config)
    const found: Suggestion[] = []
    for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
      const batch = candidates.slice(i, i + BATCH_SIZE)
      const ask = async (list: Transaction[]) => {
        const startedAt = Date.now()
        try {
          const { data, usage } = await adapter.completeJson<unknown>({
            system: classifySystem(allowNewCategories),
            prompt: buildClassifyPrompt(list, settings, history),
            schema: CLASSIFY_SCHEMA,
          })
          await logAiCall(ctx, {
            userId,
            kind: 'classify',
            provider: config.provider,
            model: config.model,
            status: 'ok',
            durationMs: Date.now() - startedAt,
            usage,
          })
          return parseClassification(data, list, settings, allowNewCategories)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          await logAiCall(ctx, {
            userId,
            kind: 'classify',
            provider: config.provider,
            model: config.model,
            status: 'error',
            durationMs: Date.now() - startedAt,
            error: message,
          })
          throw new ConvexError(message)
        }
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
    const userId: Id<'users'> = await ctx.runQuery(internal.ai.owner, {})
    const currentStatus = resolveLlmStatus()
    if (!currentStatus.configured) {
      return { ok: false, message: missingApiKeyMessage(currentStatus.provider) }
    }
    for (const model of new Set(Object.values(resolveModels()))) {
      const startedAt = Date.now()
      const config = resolveLlmConfigForModel(model)
      try {
        await createLlmAdapter(config).checkModel()
        await logAiCall(ctx, {
          userId,
          kind: 'test',
          provider: config.provider,
          model,
          status: 'ok',
          durationMs: Date.now() - startedAt,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        await logAiCall(ctx, {
          userId,
          kind: 'test',
          provider: config.provider,
          model,
          status: 'error',
          durationMs: Date.now() - startedAt,
          error: message,
        })
        return { ok: false, message }
      }
    }
    return { ok: true, message: 'Clé valide, les modèles répondent.' }
  },
})
