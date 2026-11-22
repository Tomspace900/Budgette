import { v } from 'convex/values'
import { CHANGES_TOOL, type ChangeSet, changesBlock, summarizeChanges, validateChanges } from '../src/domain/ai/changes'
import type { ChatContext } from '../src/domain/ai/context'
import { type Selection, SELECTION_TOOL, selectionBlock, summarizeSelection } from '../src/domain/ai/selection'
import { internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { httpAction, internalMutation, mutation, query, type QueryCtx } from './_generated/server'
import { logAiCall } from './aiLogs'
import { allowedOrigins, requireOwner } from './lib'
import {
  type ChatMessage,
  createLlmAdapter,
  missingApiKeyMessage,
  resolveChatThinking,
  resolveLlmConfigForModel,
  resolveLlmStatus,
  resolveModels,
  type ToolCall,
} from './llm'

const role = v.union(v.literal('user'), v.literal('model'))

/** Historique du copilote, retrouvé sur tous les appareils. */
export const list = query({
  args: {},
  returns: v.array(v.object({ role, text: v.string() })),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    return (await current(ctx, userId)).map(({ role, text }) => ({ role, text }))
  },
})

/** Messages de la conversation en cours, sans les conversations archivées. */
async function current(ctx: QueryCtx, userId: Id<'users'>) {
  const messages = await ctx.db
    .query('messages')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect()
  return messages.filter((m) => !m.archived)
}

/** Nouvelle conversation : l'ancienne est archivée, jamais effacée. */
export const clear = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    for (const m of await current(ctx, userId)) await ctx.db.patch(m._id, { archived: true })
    return null
  },
})

/** Ajoute un message et renvoie la conversation complète, dans l'ordre. */
export const append = internalMutation({
  args: { role, text: v.string() },
  handler: async (ctx, message): Promise<ChatMessage[]> => {
    const userId = await requireOwner(ctx)
    await ctx.db.insert('messages', { userId, ...message })
    return (await current(ctx, userId)).map(({ role, text }) => ({ role, text }))
  },
})

/** En-têtes CORS : seul le front déclaré dans `SITE_URL` (avec ou sans `www.`) peut appeler la route. */
function cors(request: Request): Record<string, string> {
  const allowed = allowedOrigins()
  const origin = request.headers.get('Origin')
  return {
    'Access-Control-Allow-Origin': origin && allowed.includes(origin) ? origin : allowed[0],
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

export const preflight = httpAction(async (_ctx, request) => new Response(null, { status: 204, headers: cors(request) }))

/**
 * Pose une question au copilote et renvoie sa réponse en flux de texte.
 * La question et la réponse sont enregistrées ; le contexte financier est lu sur le serveur.
 * Si le modèle du chat échoue avant d'avoir rien écrit (surcharge, quota…), le modèle du
 * classement prend le relais.
 */
export const ask = httpAction(async (ctx, request) => {
  const headers = cors(request)
  const fail = (status: number, message: string) => new Response(message, { status, headers })
  // Toute erreur repart avec les en-têtes CORS : sans eux, le navigateur ne montre que « Failed to fetch ».
  try {
    const body = (await request.json().catch(() => null)) as { question?: unknown; month?: unknown; today?: unknown } | null
    const question = typeof body?.question === 'string' ? body.question.trim() : ''
    const month = typeof body?.month === 'string' ? body.month : ''
    const today = typeof body?.today === 'string' ? body.today : ''
    if (!question || !/^\d{4}-\d{2}$/.test(month) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
      return fail(400, 'Demande invalide.')
    }

    const loaded: { userId: Id<'users'>; context: ChatContext } | null = await ctx.runQuery(internal.ai.chatContext, { month, today })
    if (loaded === null) return fail(403, 'Accès refusé.')
    const { userId, context } = loaded
    const { system, rows, catalog } = context
    const llmStatus = resolveLlmStatus()
    if (!llmStatus.configured) {
      return fail(503, missingApiKeyMessage(llmStatus.provider))
    }
    const { chat, fallback } = resolveModels()
    const messages = await ctx.runMutation(internal.chat.append, { role: 'user', text: question })

    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
    const writer = writable.getWriter()
    const encoder = new TextEncoder()
    // La réponse part tout de suite ; le flux du modèle y est recopié au fil de l'eau.
    void (async () => {
      let answer = ''
      const emit = (text: string) => {
        answer += text
        void writer.write(encoder.encode(text))
      }
      // Sélections faites par le modèle. Une correction (même titre, ou en grande partie les mêmes
      // opérations) remplace la sélection d'avant : seule la version finale s'affiche.
      const selections = new Map<string, Selection>()
      // Propositions de modifications : une nouvelle version (même titre, ou des opérations en commun)
      // remplace la précédente.
      const proposals = new Map<string, ChangeSet>()
      const onToolCall = ({ name, args }: ToolCall) => {
        if (name === CHANGES_TOOL.name) {
          const { changes, errors } = validateChanges(args, rows, catalog, month)
          const refs = new Set(changes.operations.map((o) => o.ref))
          for (const [key, previous] of proposals) {
            if (key === changes.title || previous.operations.some((o) => refs.has(o.ref))) proposals.delete(key)
          }
          if (changes.operations.length + changes.rules.length + changes.lines.length > 0) proposals.set(changes.title, changes)
          return summarizeChanges(changes, errors)
        }
        if (name !== SELECTION_TOOL.name) return { erreur: `Outil inconnu : ${name}` }
        const title = typeof args.titre === 'string' && args.titre.trim() ? args.titre.trim() : 'Sélection'
        const numbers = [...new Set((Array.isArray(args.numeros) ? args.numeros : []).map(Number))]
        const unknown = numbers.filter((n) => !rows[n - 1])
        const selection = { title, rows: numbers.flatMap((n) => rows[n - 1] ?? []), shown: args.afficher !== false }
        const ids = new Set(selection.rows.map((r) => r.id))
        for (const [key, previous] of selections) {
          const shared = previous.rows.filter((r) => ids.has(r.id)).length
          if (key === title || shared * 2 >= Math.min(previous.rows.length, ids.size)) selections.delete(key)
        }
        selections.set(title, selection)
        return summarizeSelection(selection, unknown)
      }
      const stream = async (model: string) => {
        const startedAt = Date.now()
        const config = resolveLlmConfigForModel(model, { thinking: resolveChatThinking() })
        try {
          const result = await createLlmAdapter(config).streamChat(
            { system, messages, tools: [SELECTION_TOOL, CHANGES_TOOL], onToolCall },
            emit,
          )
          await logAiCall(ctx, {
            userId,
            kind: 'chat',
            provider: config.provider,
            model,
            status: 'ok',
            durationMs: Date.now() - startedAt,
            usage: result.usage,
          })
          return result
        } catch (error) {
          await logAiCall(ctx, {
            userId,
            kind: 'chat',
            provider: config.provider,
            model,
            status: 'error',
            durationMs: Date.now() - startedAt,
            error: error instanceof Error ? error.message : String(error),
          })
          throw error
        }
      }
      try {
        try {
          await stream(chat)
        } catch (error) {
          if (answer || chat === fallback) throw error
          await stream(fallback)
        }
        // Les opérations retenues s'affichent sous la réponse, d'après les données et non le modèle.
        for (const selection of selections.values()) if (selection.shown && selection.rows.length) emit(selectionBlock(selection))
        // Les modifications proposées s'affichent en carte, appliquée par l'utilisateur.
        for (const changes of proposals.values()) emit(changesBlock(changes))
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
      headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    return fail(500, error instanceof Error ? error.message : 'Budgette a rencontré une erreur.')
  }
})
