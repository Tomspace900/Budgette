const BASE = 'https://generativelanguage.googleapis.com/v1beta'

export interface GeminiConfig {
  apiKey: string
  model: string
  /** Niveau de réflexion du modèle ; à défaut, celui du modèle (« medium » pour 3.8 Flash). */
  thinking?: 'minimal' | 'low' | 'medium' | 'high'
  /** Remplaçable dans les tests. */
  fetch?: typeof fetch
}

export interface ChatMessage {
  role: 'user' | 'model'
  text: string
}

interface GeminiPart {
  text?: string
  /** Résumé de réflexion : jamais montré à l'utilisateur. */
  thought?: boolean
  functionCall?: { name: string; args?: Record<string, unknown> }
  /** Signature de réflexion, à renvoyer telle quelle avec l'appel d'outil qui la porte. */
  thoughtSignature?: string
}
interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[]
  promptFeedback?: { blockReason?: string }
  error?: { message?: string }
}

async function call(config: GeminiConfig, path: string, init?: RequestInit): Promise<Response> {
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

/** Vérifie que la clé donne accès au modèle. */
export async function checkModel(config: GeminiConfig): Promise<void> {
  await call(config, `models/${encodeURIComponent(config.model)}`)
}

/** Réponse JSON contrainte par un schéma. */
export async function generateJson<T>(
  config: GeminiConfig,
  request: { system: string; prompt: string; schema: unknown },
): Promise<T> {
  const response = await call(config, `models/${encodeURIComponent(config.model)}:generateContent`, {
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
  })
  const text = textOf((await response.json()) as GeminiResponse)
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error("Gemini n'a pas renvoyé un JSON valide.")
  }
}

/** Outil proposé au modèle, au format des déclarations de fonctions Gemini. */
export interface ToolDeclaration {
  name: string
  description: string
  parameters: unknown
}

export interface ToolCall {
  name: string
  args: Record<string, unknown>
}

/** Tours d'appels d'outils au-delà desquels on cesse de répondre aux appels. */
const MAX_TOOL_ROUNDS = 4

/**
 * Conversation en flux : `onDelta` reçoit chaque fragment de texte. Renvoie le texte complet.
 * Si le modèle appelle un outil, `onToolCall` calcule la réponse, qui lui est renvoyée avant
 * qu'il poursuive ; le texte des tours successifs s'enchaîne dans le même flux.
 */
export async function streamChat(
  config: GeminiConfig,
  request: {
    system: string
    messages: ChatMessage[]
    tools?: ToolDeclaration[]
    onToolCall?: (call: ToolCall) => unknown
    signal?: AbortSignal
  },
  onDelta: (text: string) => void,
): Promise<string> {
  const contents: { role: string; parts: unknown[] }[] = request.messages.map((m) => ({
    role: m.role,
    parts: [{ text: m.text }],
  }))
  let full = ''
  for (let round = 0; ; round++) {
    const turn = (c: GeminiConfig) =>
      streamTurn(c, request.system, contents, request.tools, request.signal, (delta) => {
        full += delta
        onDelta(delta)
      })
    // Un modèle qui n'accepte pas ce niveau de réflexion répond quand même, avec le sien.
    const parts = await turn(config).catch((error: unknown) => {
      if (!config.thinking || !/thinking/i.test(String(error))) throw error
      config = { ...config, thinking: undefined }
      return turn(config)
    })
    const calls = parts.filter((p) => p.functionCall)
    if (calls.length === 0 || !request.onToolCall || round >= MAX_TOOL_ROUNDS) return full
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
}

/** Un tour du modèle, lu en flux ; renvoie toutes ses parties (texte, appels d'outils, signatures). */
async function streamTurn(
  config: GeminiConfig,
  system: string,
  contents: unknown[],
  tools: ToolDeclaration[] | undefined,
  signal: AbortSignal | undefined,
  onDelta: (text: string) => void,
): Promise<GeminiPart[]> {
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
  let buffer = ''
  const flush = (line: string) => {
    if (!line.startsWith('data:')) return
    const body = JSON.parse(line.slice(5)) as GeminiResponse
    textOf(body) // signale une demande bloquée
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
  return parts
}
