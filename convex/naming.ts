import { v } from 'convex/values'
import { classificationOrder } from '../src/domain/ai/classify'
import { buildNamingPrompt, NAMING_SCHEMA, NAMING_SYSTEM, namingCandidates, type NamingSuggestion, parseNaming } from '../src/domain/ai/naming'
import type { Transaction } from '../src/domain/types'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { internalAction, internalMutation, internalQuery, mutation, type MutationCtx, type QueryCtx } from './_generated/server'
import { logAiCall } from './aiLogs'
import { applyNaming, buildSettingsFrom, loadAnnotationsFor, toDomain } from './flows'
import { firstUserId, requireOwner } from './lib'
import { createLlmAdapter, resolveLlmConfig, resolveLlmStatus } from './llm'
import { loadStoredSettings } from './settings'

/** Opérations par demande, et demandes par passage : le reste attend le passage suivant. */
const BATCH_SIZE = 40
const BATCHES_PER_RUN = 3
const MAX_PER_RUN = BATCH_SIZE * BATCHES_PER_RUN

interface Batch {
  candidates: Transaction[]
  prompt: string
}

/**
 * Lance le nommage de fond, sauf s'il est déjà prévu ou en cours : celui-là reprendra, en fin de
 * passage, ce qui reste à nommer.
 */
export async function scheduleNaming(ctx: MutationCtx): Promise<void> {
  // La table des tâches programmées n'a pas d'index sur l'état ; elle ne garde que quelques jours.
  const scheduled = await ctx.db.system.query('_scheduled_functions').collect()
  const busy = scheduled.some(
    (f) => f.name.includes('autoName') && (f.state.kind === 'pending' || f.state.kind === 'inProgress'),
  )
  if (!busy) await ctx.scheduler.runAfter(0, internal.naming.autoName, {})
}

/** Après un classement par Gemini : nommer ce que les règles ou la main ont classé. */
export const request = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await requireOwner(ctx)
    await scheduleNaming(ctx)
    return null
  },
})

/** Demande pour une liste d'opérations, dans l'ordre où Gemini les lit (lectures indexées). */
async function batchOf(
  ctx: QueryCtx,
  ids: string[] | null,
): Promise<{ userId: Id<'users'>; remaining: number; batches: Batch[] } | null> {
  const userId = await firstUserId(ctx)
  if (!userId) return null
  const saved = await loadStoredSettings(ctx, userId)

  let collected: Transaction[] = []
  let collectedAnns: Doc<'annotations'>[] = []
  let hasMore = false

  if (ids) {
    const docs = (
      await Promise.all(
        ids.map((txId) =>
          ctx.db.query('transactions').withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId)).unique(),
        ),
      )
    ).filter((d): d is Doc<'transactions'> => d !== null && !d.superseded)
    const anns = await loadAnnotationsFor(ctx, userId, docs.map((d) => d.txId))
    const { settings } = buildSettingsFrom(saved, anns)
    const looked = new Set(anns.filter((a) => a.named).map((a) => a.txId))
    collected = namingCandidates(applyNaming(docs.map(toDomain), anns), settings, looked).sort((a, b) =>
      b.date.localeCompare(a.date),
    )
    collectedAnns = anns
  } else {
    // Parcours indexé du plus récent au plus ancien, arrêté dès qu'un passage complet (+1) est rempli.
    const pickedDocs: Doc<'transactions'>[] = []
    const pickedAnns: Doc<'annotations'>[] = []
    for await (const doc of ctx.db
      .query('transactions')
      .withIndex('by_user_date', (q) => q.eq('userId', userId).eq('superseded', false))
      .order('desc')) {
      const ann = await ctx.db
        .query('annotations')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', doc.txId))
        .unique()
      if (ann?.named || ann?.label || ann?.description) continue
      const anns = ann ? [ann] : []
      const { settings } = buildSettingsFrom(saved, anns)
      const [candidate] = namingCandidates(applyNaming([toDomain(doc)], anns), settings, new Set())
      if (!candidate) continue
      if (pickedDocs.length >= MAX_PER_RUN) {
        hasMore = true
        break
      }
      pickedDocs.push(doc)
      if (ann) pickedAnns.push(ann)
    }
    collected = applyNaming(pickedDocs.map(toDomain), pickedAnns)
    collectedAnns = pickedAnns
  }

  const { settings, exceptionalIds } = buildSettingsFrom(saved, collectedAnns)
  const batches: Batch[] = []
  for (let i = 0; i < Math.min(collected.length, MAX_PER_RUN); i += BATCH_SIZE) {
    const candidates = classificationOrder(collected.slice(i, i + BATCH_SIZE))
    batches.push({ candidates, prompt: buildNamingPrompt(candidates, settings, exceptionalIds) })
  }
  return { userId, remaining: collected.length + (hasMore ? 1 : 0), batches }
}

/**
 * Ce qu'un passage soumet à Gemini : les opérations classées, sans libellé choisi ni description,
 * pas encore regardées.
 */
export const backlog = internalQuery({
  args: { ids: v.optional(v.array(v.string())) },
  handler: async (ctx, { ids }) => {
    const found = await batchOf(ctx, ids ?? null)
    return found && { userId: found.userId, remaining: found.remaining, batches: found.batches }
  },
})

/**
 * Nommage de fond, lancé après un import et après un classement par Gemini. Chaque opération à
 * laquelle Gemini répond est marquée regardée, qu'il change son libellé ou non ; une opération
 * oubliée est redemandée une fois, puis au passage suivant. Un passage qui avance et laisse du
 * travail en programme un autre.
 */
export const autoName = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx): Promise<null> => {
    if (!resolveLlmStatus().configured) return null
    type Backlog = { userId: Id<'users'>; remaining: number; batches: Batch[] } | null
    const input: Backlog = await ctx.runQuery(internal.naming.backlog, {})
    if (!input || input.batches.length === 0) return null

    const config = resolveLlmConfig('classify')
    const adapter = createLlmAdapter(config)
    const ask = async ({ candidates, prompt }: Batch) => {
      const startedAt = Date.now()
      try {
        const { data, usage } = await adapter.completeJson<unknown>({
          system: NAMING_SYSTEM,
          prompt,
          schema: NAMING_SCHEMA,
        })
        await logAiCall(ctx, {
          userId: input.userId,
          kind: 'naming',
          provider: config.provider,
          model: config.model,
          status: 'ok',
          durationMs: Date.now() - startedAt,
          usage,
        })
        return parseNaming(data, candidates)
      } catch (error) {
        await logAiCall(ctx, {
          userId: input.userId,
          kind: 'naming',
          provider: config.provider,
          model: config.model,
          status: 'error',
          durationMs: Date.now() - startedAt,
          error: error instanceof Error ? error.message : String(error),
        })
        // Modèle indisponible : rien n'est marqué, tout sera repris au passage suivant.
        return { suggestions: [], answered: [] }
      }
    }
    let looked = 0
    for (const batch of input.batches) {
      const first = await ask(batch)
      const answered = new Set(first.answered)
      const suggestions: NamingSuggestion[] = [...first.suggestions]
      const forgotten = batch.candidates.filter((t) => !answered.has(t.id)).map((t) => t.id)
      if (forgotten.length > 0 && answered.size > 0) {
        const retry: Backlog = await ctx.runQuery(internal.naming.backlog, { ids: forgotten })
        for (const again of retry?.batches ?? []) {
          const second = await ask(again)
          second.answered.forEach((id) => answered.add(id))
          suggestions.push(...second.suggestions)
        }
      }
      if (answered.size === 0) continue
      looked += answered.size
      await ctx.runMutation(internal.annotations.applyNaming, {
        userId: input.userId,
        looked: [...answered],
        items: suggestions.map(({ transactionId, ...naming }) => ({ txId: transactionId, ...naming })),
      })
    }
    if (looked > 0 && input.remaining > looked) await ctx.runMutation(internal.naming.again, {})
    return null
  },
})

/** Passage suivant, programmé par le précédent. */
export const again = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await ctx.scheduler.runAfter(0, internal.naming.autoName, {})
    return null
  },
})
