import {
  mergeUsage,
  type CompleteJsonRequest,
  type CompleteJsonResult,
  type LlmAdapter,
  type LlmConfig,
  type LlmUsage,
  type StreamChatRequest,
  type StreamChatResult,
  type ToolDeclaration,
} from './types'

const BASE = 'https://generativelanguage.googleapis.com/v1beta'

/** Tours d'appels d'outils au-delà desquels on cesse de répondre aux appels. */
const MAX_TOOL_ROUNDS = 4

interface GeminiPart {
  text?: string
  /** Résumé de réflexion : jamais montré à l'utilisateur. */
  thought?: boolean
  functionCall?: { name: string; args?: Record<string, unknown> }
  /** Signature de réflexion, à renvoyer telle quelle avec l'appel d'outil qui la porte. */
  thoughtSignature?: string
}

interface GeminiUsageMetadata {
  promptTokenCount?: number
  candidatesTokenCount?: number
}

interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[]
  promptFeedback?: { blockReason?: string }
  usageMetadata?: GeminiUsageMetadata
  error?: { message?: string }
}

async function call(config: LlmConfig, path: string, init?: RequestInit): Promise<Response> {
  const doFetch = config.fetch ?? fetch
  let response: Response
  try {
    response = await doFetch(`${BASE}/${path}`, {
      ...init,
      // La clé voyage dans un en-tête, jamais dans l'URL.
      headers: { 'content-type': 'application/json', 'x-goog-api-key': config.apiKey },
    })
  } catch {
    throw new Error('Gemini est injoignable : vérifiez la connexion.')
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as GeminiResponse
    throw new Error(describeError(response.status, body.error?.message, config.model))
  }
  return response
}

function describeError(status: number, message: string | undefined, model: string): string {
  if (status === 400 && /API key/i.test(message ?? '')) return 'Clé API Gemini invalide.'
  if (status === 401 || status === 403) return 'Clé API Gemini refusée.'
  if (status === 404) return `Modèle « ${model} » introuvable pour cette clé.`
  if (status === 429) return 'Quota Gemini atteint : réessayez dans un instant.'
  return message ? `Gemini : ${message}` : `Gemini a répondu avec une erreur ${status}.`
}

function textOf(body: GeminiResponse): string {
  if (body.promptFeedback?.blockReason) {
    throw new Error(`Gemini a bloqué la demande (${body.promptFeedback.blockReason}).`)
  }
  return body.candidates?.[0]?.content?.parts?.map((p) => (p.thought ? '' : (p.text ?? ''))).join('') ?? ''
}

function usageOf(meta: GeminiUsageMetadata | undefined): LlmUsage | undefined {
  if (!meta) return undefined
  const inputTokens = typeof meta.promptTokenCount === 'number' ? meta.promptTokenCount : undefined
  const outputTokens = typeof meta.candidatesTokenCount === 'number' ? meta.candidatesTokenCount : undefined
  if (inputTokens === undefined && outputTokens === undefined) return undefined
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
  }
}

/** Un tour du modèle, lu en flux ; renvoie toutes ses parties (texte, appels d'outils, signatures) et son usage. */
async function streamTurn(
  config: LlmConfig,
  system: string,
  contents: unknown[],
  tools: ToolDeclaration[] | undefined,
  signal: AbortSignal | undefined,
  onDelta: (text: string) => void,
): Promise<{ parts: GeminiPart[]; usage?: LlmUsage }> {
  const response = await call(
    config,
    `models/${encodeURIComponent(config.model)}:streamGenerateContent?alt=sse`,
    {
      method: 'POST',
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        ...(tools ? { tools: [{ functionDeclarations: tools }] } : {}),
        ...(config.thinking ? { generationConfig: { thinkingConfig: { thinkingLevel: config.thinking } } } : {}),
      }),
    },
  )

  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  const parts: GeminiPart[] = []
  let usage: LlmUsage | undefined
  let buffer = ''
  const flush = (line: string) => {
    if (!line.startsWith('data:')) return
    const payload = line.slice(5).trim()
    if (!payload) return
    const body = JSON.parse(payload) as GeminiResponse
    textOf(body) // signale une demande bloquée
    const chunkUsage = usageOf(body.usageMetadata)
    if (chunkUsage) usage = chunkUsage
    for (const part of body.candidates?.[0]?.content?.parts ?? []) {
      parts.push(part)
      if (part.text && !part.thought) onDelta(part.text)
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
  return { parts, usage }
}

export function createGeminiAdapter(initialConfig: LlmConfig): LlmAdapter {
  return {
    provider: 'gemini',

    async checkModel(): Promise<void> {
      await call(initialConfig, `models/${encodeURIComponent(initialConfig.model)}`)
    },

    async completeJson<T>(request: CompleteJsonRequest): Promise<CompleteJsonResult<T>> {
      const response = await call(
        initialConfig,
        `models/${encodeURIComponent(initialConfig.model)}:generateContent`,
        {
          method: 'POST',
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: request.system }] },
            contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
            generationConfig: {
              temperature: 0,
              responseMimeType: 'application/json',
              responseSchema: request.schema,
            },
          }),
        },
      )
      const body = (await response.json()) as GeminiResponse
      const text = textOf(body)
      const usage = usageOf(body.usageMetadata)
      try {
        return { data: JSON.parse(text) as T, usage }
      } catch {
        throw new Error("Gemini n'a pas renvoyé un JSON valide.")
      }
    },

    async streamChat(request: StreamChatRequest, onDelta: (text: string) => void): Promise<StreamChatResult> {
      let config = initialConfig
      const contents: { role: string; parts: unknown[] }[] = request.messages.map((m) => ({
        role: m.role,
        parts: [{ text: m.text }],
      }))
      let full = ''
      let totalUsage: LlmUsage | undefined
      for (let round = 0; ; round++) {
        const turn = (c: LlmConfig) =>
          streamTurn(c, request.system, contents, request.tools, request.signal, (delta) => {
            full += delta
            onDelta(delta)
          })
        // Un modèle qui n'accepte pas ce niveau de réflexion répond quand même, avec le sien.
        const { parts, usage } = await turn(config).catch((error: unknown) => {
          if (!config.thinking || !/thinking/i.test(String(error))) throw error
          config = { ...config, thinking: undefined }
          return turn(config)
        })
        totalUsage = mergeUsage(totalUsage, usage)
        const calls = parts.filter((p) => p.functionCall)
        if (calls.length === 0 || !request.onToolCall || round >= MAX_TOOL_ROUNDS) {
          return { text: full, usage: totalUsage }
        }
        contents.push({ role: 'model', parts })
        contents.push({
          role: 'user',
          parts: calls.map(({ functionCall }) => ({
            functionResponse: {
              name: functionCall!.name,
              response: { resultat: request.onToolCall!({ name: functionCall!.name, args: functionCall!.args ?? {} }) },
            },
          })),
        })
      }
    },
  }
}
