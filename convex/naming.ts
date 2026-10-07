import { v } from 'convex/values'
import { classificationOrder } from '../src/domain/ai/classify'
import { generateJson } from '../src/domain/ai/gemini'
import { buildNamingPrompt, NAMING_SCHEMA, NAMING_SYSTEM, namingCandidates, type NamingSuggestion, parseNaming } from '../src/domain/ai/naming'
import type { Transaction } from '../src/domain/types'
import { internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { internalAction, internalMutation, internalQuery, mutation, type MutationCtx, type QueryCtx } from './_generated/server'
import { models, snapshot } from './ai'
import { firstUserId, requireOwner } from './lib'

/** Opérations par demande, et demandes par passage : le reste attend le passage suivant. */
const BATCH_SIZE = 40
const BATCHES_PER_RUN = 3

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

/** Demande pour une liste d'opérations, dans l'ordre où Gemini les lit. */
async function batchOf(ctx: QueryCtx, ids: string[] | null): Promise<{ userId: Id<'users'>; all: Transaction[]; batches: Batch[] } | null> {
  const userId = await firstUserId(ctx)
  const data = userId && (await snapshot(ctx, userId))
  if (!userId || !data) return null
  const exceptional = new Set(data.exceptionalIds)
  const wanted = ids && new Set(ids)
  // Les plus récentes d'abord : ce sont celles qu'on regarde.
  const all = namingCandidates(data.transactions, data.settings, new Set(data.lookedIds))
    .filter((t) => !wanted || wanted.has(t.id))
    .sort((a, b) => b.date.localeCompare(a.date))
  const batches: Batch[] = []
  for (let i = 0; i < Math.min(all.length, BATCH_SIZE * BATCHES_PER_RUN); i += BATCH_SIZE) {
    const candidates = classificationOrder(all.slice(i, i + BATCH_SIZE))
    // Les demandes sont écrites ici, avec les réglages complets, qui ne quittent pas la requête.
    batches.push({ candidates, prompt: buildNamingPrompt(candidates, data.settings, exceptional) })
  }
  return { userId, all, batches }
}

/**
 * Ce qu'un passage soumet à Gemini : les opérations classées, sans libellé choisi ni description,
 * pas encore regardées.
 */
export const backlog = internalQuery({
  args: { ids: v.optional(v.array(v.string())) },
  handler: async (ctx, { ids }) => {
    const found = await batchOf(ctx, ids ?? null)
    return found && { userId: found.userId, remaining: found.all.length, batches: found.batches }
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
    const key = process.env.GEMINI_API_KEY
    if (!key) return null
    type Backlog = { userId: Id<'users'>; remaining: number; batches: Batch[] } | null
    const input: Backlog = await ctx.runQuery(internal.naming.backlog, {})
    if (!input || input.batches.length === 0) return null

    const config = { apiKey: key, model: models().classify }
    const ask = async ({ candidates, prompt }: Batch) => {
      try {
        return parseNaming(await generateJson<unknown>(config, { system: NAMING_SYSTEM, prompt, schema: NAMING_SCHEMA }), candidates)
      } catch {
        // Gemini indisponible : rien n'est marqué, tout sera repris au passage suivant.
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
