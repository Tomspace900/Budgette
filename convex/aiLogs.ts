import { v } from 'convex/values'
import { internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { internalMutation, query, type ActionCtx } from './_generated/server'
import { requireOwner } from './lib'
import type { LlmProviderId, LlmUsage } from './llm/types'
import { aiCallKind, aiProvider } from './schema'

export const MAX_LOGS_PER_USER = 500
const MAX_ERROR_LENGTH = 300

const SECRET_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /([?&]key=)[^&\s]+/gi,
  /\bAIza[0-9A-Za-z_-]{10,}\b/g,
  /\bsk-[0-9A-Za-z_-]{10,}\b/g,
]

export function sanitizeLogError(error: string | undefined): string | undefined {
  if (!error) return undefined
  let cleaned = error
  for (const pattern of SECRET_PATTERNS) {
    cleaned = cleaned.replace(pattern, (_match, prefix) =>
      typeof prefix === 'string' ? `${prefix}[redacted]` : '[redacted]',
    )
  }
  cleaned = cleaned.replace(/\s+/g, ' ').trim()
  if (!cleaned) return undefined
  return cleaned.length > MAX_ERROR_LENGTH ? `${cleaned.slice(0, MAX_ERROR_LENGTH - 1)}…` : cleaned
}

/** Enregistre un appel LLM et purge au-delà de 500 entrées pour cet utilisateur. */
export const record = internalMutation({
  args: {
    userId: v.id('users'),
    kind: aiCallKind,
    provider: aiProvider,
    model: v.string(),
    status: v.union(v.literal('ok'), v.literal('error')),
    durationMs: v.number(),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    error: v.optional(v.string()),
    createdAt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const error = sanitizeLogError(args.error)
    await ctx.db.insert('aiCallLogs', {
      userId: args.userId,
      kind: args.kind,
      provider: args.provider,
      model: args.model,
      status: args.status,
      durationMs: Math.max(0, Math.round(args.durationMs)),
      ...(args.inputTokens !== undefined ? { inputTokens: args.inputTokens } : {}),
      ...(args.outputTokens !== undefined ? { outputTokens: args.outputTokens } : {}),
      ...(error !== undefined ? { error } : {}),
      createdAt: args.createdAt ?? Date.now(),
    })

    const all = await ctx.db
      .query('aiCallLogs')
      .withIndex('by_user_time', (q) => q.eq('userId', args.userId))
      .order('desc')
      .collect()
    for (const old of all.slice(MAX_LOGS_PER_USER)) {
      await ctx.db.delete(old._id)
    }
    return null
  },
})

/** Derniers appels LLM du propriétaire, du plus récent au plus ancien (défaut 20, max 100). */
export const list = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      _id: v.id('aiCallLogs'),
      kind: aiCallKind,
      provider: aiProvider,
      model: v.string(),
      status: v.union(v.literal('ok'), v.literal('error')),
      durationMs: v.number(),
      inputTokens: v.optional(v.number()),
      outputTokens: v.optional(v.number()),
      error: v.optional(v.string()),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx, { limit }) => {
    const userId = await requireOwner(ctx)
    const count = Math.min(Math.max(1, Math.floor(limit ?? 20)), 100)
    const rows = await ctx.db
      .query('aiCallLogs')
      .withIndex('by_user_time', (q) => q.eq('userId', userId))
      .order('desc')
      .take(count)
    return rows.map(({ _id, kind, provider, model, status, durationMs, inputTokens, outputTokens, error, createdAt }) => ({
      _id,
      kind,
      provider,
      model,
      status,
      durationMs,
      ...(inputTokens !== undefined ? { inputTokens } : {}),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
      ...(error !== undefined ? { error } : {}),
      createdAt,
    }))
  },
})

/** Journalise un appel LLM sans jamais faire échouer l'appel métier en cas d'erreur d'écriture. */
export async function logAiCall(
  ctx: Pick<ActionCtx, 'runMutation'>,
  entry: {
    userId: Id<'users'>
    kind: 'chat' | 'classify' | 'naming' | 'test'
    provider: LlmProviderId
    model: string
    status: 'ok' | 'error'
    durationMs: number
    usage?: LlmUsage
    error?: string
  },
): Promise<void> {
  try {
    await ctx.runMutation(internal.aiLogs.record, {
      userId: entry.userId,
      kind: entry.kind,
      provider: entry.provider,
      model: entry.model,
      status: entry.status,
      durationMs: entry.durationMs,
      ...(entry.usage?.inputTokens !== undefined ? { inputTokens: entry.usage.inputTokens } : {}),
      ...(entry.usage?.outputTokens !== undefined ? { outputTokens: entry.usage.outputTokens } : {}),
      ...(entry.error !== undefined ? { error: entry.error } : {}),
    })
  } catch {
    // La journalisation ne doit jamais faire échouer l'appel métier.
  }
}
