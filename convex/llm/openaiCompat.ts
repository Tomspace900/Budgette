import {
  mergeUsage,
  type CompleteJsonRequest,
  type CompleteJsonResult,
  type LlmAdapter,
  type LlmConfig,
  type LlmUsage,
  type StreamChatRequest,
  type StreamChatResult,
} from './types'

const DEFAULT_BASE = 'https://api.openai.com/v1'
const MAX_TOOL_ROUNDS = 4

interface OpenAiUsage {
  prompt_tokens?: number
  completion_tokens?: number
}

interface OpenAiCompletionResponse {
  choices?: { message?: { content?: string | null } }[]
  usage?: OpenAiUsage
  error?: { message?: string }
}

interface OpenAiStreamChunk {
  choices?: {
    delta?: {
      content?: string | null
      tool_calls?: {
        index: number
        id?: string
        function?: { name?: string; arguments?: string }
      }[]
    }
  }[]
  usage?: OpenAiUsage
  error?: { message?: string }
}

/**
 * Convertit un schéma au format Gemini (types en majuscules : `OBJECT`, `ARRAY`, `STRING`, …)
 * en JSON Schema standard (types en minuscules) attendu par les API OpenAI-compatibles.
 */
export function normalizeJsonSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(normalizeJsonSchema)
  if (!schema || typeof schema !== 'object') return schema
  const src = schema as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(src)) {
    if (key === 'type' && typeof value === 'string') {
      out.type = value.toLowerCase()
    } else if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      const props: Record<string, unknown> = {}
      for (const [propKey, propVal] of Object.entries(value as Record<string, unknown>)) {
        props[propKey] = normalizeJsonSchema(propVal)
      }
      out.properties = props
    } else if (key === 'items' || key === 'anyOf' || key === 'oneOf' || key === 'allOf') {
      out[key] = normalizeJsonSchema(value)
    } else {
      out[key] = value
    }
  }
  return out
}

function usageOf(usage: OpenAiUsage | undefined): LlmUsage | undefined {
  if (!usage) return undefined
  const inputTokens = typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : undefined
  const outputTokens = typeof usage.completion_tokens === 'number' ? usage.completion_tokens : undefined
  if (inputTokens === undefined && outputTokens === undefined) return undefined
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
  }
}

function describeError(status: number, message: string | undefined, model: string): string {
  if (status === 401 || status === 403) return 'Clé API refusée.'
  if (status === 404) return `Modèle « ${model} » introuvable pour cette clé.`
  if (status === 429) return 'Quota API atteint : réessayez dans un instant.'
  return message ? `IA : ${message}` : `Le fournisseur IA a répondu avec une erreur ${status}.`
}

async function call(config: LlmConfig, path: string, init?: RequestInit): Promise<Response> {
  const baseUrl = (config.baseUrl || DEFAULT_BASE).replace(/\/+$/, '')
  const doFetch = config.fetch ?? fetch
  let response: Response
  try {
    response = await doFetch(`${baseUrl}/${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
    })
  } catch {
    throw new Error('Le fournisseur IA est injoignable : vérifiez la connexion.')
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as OpenAiCompletionResponse
    throw new Error(describeError(response.status, body.error?.message, config.model))
  }
  return response
}

interface AccumulatedToolCall {
  id: string
  name: string
  arguments: string
}

async function streamTurn(
  config: LlmConfig,
  messages: unknown[],
  tools: unknown[] | undefined,
  signal: AbortSignal | undefined,
  onDelta: (text: string) => void,
): Promise<{ text: string; toolCalls: AccumulatedToolCall[]; usage?: LlmUsage }> {
  const response = await call(config, 'chat/completions', {
    method: 'POST',
    signal,
    body: JSON.stringify({
      model: config.model,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      ...(tools && tools.length > 0 ? { tools } : {}),
    }),
  })

  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let turnText = ''
  let usage: LlmUsage | undefined
  const toolCallsByIndex = new Map<number, AccumulatedToolCall>()
  let buffer = ''

  const flush = (line: string) => {
    if (!line.startsWith('data:')) return
    const payload = line.slice(5).trim()
    if (!payload || payload === '[DONE]') return
    const chunk = JSON.parse(payload) as OpenAiStreamChunk
    if (chunk.error?.message) throw new Error(`IA : ${chunk.error.message}`)
    const chunkUsage = usageOf(chunk.usage)
    if (chunkUsage) usage = chunkUsage
    const delta = chunk.choices?.[0]?.delta
    if (!delta) return
    if (delta.content) {
      turnText += delta.content
      onDelta(delta.content)
    }
    for (const tc of delta.tool_calls ?? []) {
      const entry = toolCallsByIndex.get(tc.index) ?? { id: '', name: '', arguments: '' }
      if (tc.id) entry.id = tc.id
      if (tc.function?.name) entry.name += tc.function.name
      if (tc.function?.arguments) entry.arguments += tc.function.arguments
      toolCallsByIndex.set(tc.index, entry)
    }
  }

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    lines.forEach(flush)
  }
  flush(buffer)

  const toolCalls = [...toolCallsByIndex.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, tc], i) => ({ ...tc, id: tc.id || `call_${i}` }))

  return { text: turnText, toolCalls, usage }
}

function parseToolArgs(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

export function createOpenAiAdapter(config: LlmConfig): LlmAdapter {
  return {
    provider: 'openai',

    async checkModel(): Promise<void> {
      await call(config, `models/${encodeURIComponent(config.model)}`)
    },

    async completeJson<T>(request: CompleteJsonRequest): Promise<CompleteJsonResult<T>> {
      const normalized = normalizeJsonSchema(request.schema)
      const isRootArray = Boolean(
        normalized && typeof normalized === 'object' && (normalized as { type?: unknown }).type === 'array',
      )
      const effectiveSchema = isRootArray
        ? {
            type: 'object',
            properties: { items: normalized },
            required: ['items'],
            additionalProperties: false,
          }
        : normalized

      const response = await call(config, 'chat/completions', {
        method: 'POST',
        body: JSON.stringify({
          model: config.model,
          temperature: 0,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.prompt },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'response',
              schema: effectiveSchema,
            },
          },
        }),
      })
      const body = (await response.json()) as OpenAiCompletionResponse
      const content = body.choices?.[0]?.message?.content ?? ''
      const usage = usageOf(body.usage)
      let parsed: unknown
      try {
        parsed = JSON.parse(content)
      } catch {
        throw new Error("Le fournisseur IA n'a pas renvoyé un JSON valide.")
      }
      if (isRootArray && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const items = (parsed as { items?: unknown }).items
        if (Array.isArray(items)) return { data: items as T, usage }
      }
      return { data: parsed as T, usage }
    },

    async streamChat(request: StreamChatRequest, onDelta: (text: string) => void): Promise<StreamChatResult> {
      const messages: unknown[] = [
        { role: 'system', content: request.system },
        ...request.messages.map((m) => ({
          role: m.role === 'model' ? 'assistant' : 'user',
          content: m.text,
        })),
      ]
      const tools = request.tools?.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: normalizeJsonSchema(t.parameters),
        },
      }))

      let full = ''
      let totalUsage: LlmUsage | undefined
      for (let round = 0; ; round++) {
        const { text, toolCalls, usage } = await streamTurn(
          config,
          messages,
          tools,
          request.signal,
          (delta) => {
            full += delta
            onDelta(delta)
          },
        )
        totalUsage = mergeUsage(totalUsage, usage)
        if (toolCalls.length === 0 || !request.onToolCall || round >= MAX_TOOL_ROUNDS) {
          return { text: full, usage: totalUsage }
        }
        messages.push({
          role: 'assistant',
          content: text || null,
          tool_calls: toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: tc.arguments },
          })),
        })
        for (const tc of toolCalls) {
          const result = request.onToolCall({ name: tc.name, args: parseToolArgs(tc.arguments) })
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(result),
          })
        }
      }
    },
  }
}
