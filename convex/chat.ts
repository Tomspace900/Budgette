import { v } from 'convex/values'
import { type ChatMessage, streamChat } from '../src/domain/ai/gemini'
import { internal } from './_generated/api'
import { httpAction, internalMutation, mutation, query } from './_generated/server'
import { apiKey, models } from './ai'
import { relyingParty, requireOwner } from './lib'

const role = v.union(v.literal('user'), v.literal('model'))

/** Historique du copilote, retrouvé sur tous les appareils. */
export const list = query({
  args: {},
  returns: v.array(v.object({ role, text: v.string() })),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const messages = await ctx.db
      .query('messages')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    return messages.map(({ role, text }) => ({ role, text }))
  },
})

export const clear = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const messages = await ctx.db
      .query('messages')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    for (const m of messages) await ctx.db.delete(m._id)
    return null
  },
})

/** Ajoute un message et renvoie la conversation complète, dans l'ordre. */
export const append = internalMutation({
  args: { role, text: v.string() },
  handler: async (ctx, message): Promise<ChatMessage[]> => {
    const userId = await requireOwner(ctx)
    await ctx.db.insert('messages', { userId, ...message })
    const messages = await ctx.db
      .query('messages')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    return messages.map(({ role, text }) => ({ role, text }))
  },
})

/** En-têtes CORS : seul le front déclaré dans `SITE_URL` peut appeler la route. */
function cors(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': relyingParty().origin,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

export const preflight = httpAction(async () => new Response(null, { status: 204, headers: cors() }))

/**
 * Pose une question au copilote et renvoie sa réponse en flux de texte.
 * La question et la réponse sont enregistrées ; le contexte financier est lu sur le serveur.
 */
export const ask = httpAction(async (ctx, request) => {
  const fail = (status: number, message: string) => new Response(message, { status, headers: cors() })
  const body = (await request.json().catch(() => null)) as { question?: unknown; month?: unknown; today?: unknown } | null
  const question = typeof body?.question === 'string' ? body.question.trim() : ''
  const month = typeof body?.month === 'string' ? body.month : ''
  const today = typeof body?.today === 'string' ? body.today : ''
  if (!question || !/^\d{4}-\d{2}$/.test(month) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    return fail(400, 'Demande invalide.')
  }

  const system = await ctx.runQuery(internal.ai.chatContext, { month, today })
  if (system === null) return fail(403, 'Accès refusé.')
  let config: { apiKey: string; model: string }
  try {
    config = { apiKey: apiKey(), model: models().chat }
  } catch {
    return fail(503, "Gemini n'est pas configuré sur le serveur.")
  }
  const messages = await ctx.runMutation(internal.chat.append, { role: 'user', text: question })

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const writer = writable.getWriter()
  const encoder = new TextEncoder()
  // La réponse part tout de suite ; le flux Gemini y est recopié au fil de l'eau.
  void (async () => {
    let answer = ''
    try {
      answer = await streamChat(config, { system, messages }, (delta) => {
        void writer.write(encoder.encode(delta))
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await writer.write(encoder.encode(answer ? `\n\n[${message}]` : message))
      answer = answer || message
    } finally {
      if (answer) await ctx.runMutation(internal.chat.append, { role: 'model', text: answer })
      await writer.close()
    }
  })()

  return new Response(readable, {
    headers: { ...cors(), 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  })
})
