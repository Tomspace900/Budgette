const BASE = 'https://generativelanguage.googleapis.com/v1beta'

export interface GeminiConfig {
  apiKey: string
  model: string
  /** Remplaçable dans les tests. */
  fetch?: typeof fetch
}

export interface ChatMessage {
  role: 'user' | 'model'
  text: string
}

interface GeminiPart {
  text?: string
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
  return body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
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

/** Conversation en flux : `onDelta` reçoit chaque fragment de texte. Renvoie le texte complet. */
export async function streamChat(
  config: GeminiConfig,
  request: { system: string; messages: ChatMessage[]; signal?: AbortSignal },
  onDelta: (text: string) => void,
): Promise<string> {
  const response = await call(
    config,
    `models/${encodeURIComponent(config.model)}:streamGenerateContent?alt=sse`,
    {
      method: 'POST',
      signal: request.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: request.system }] },
        contents: request.messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
      }),
    },
  )

  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''
  const flush = (line: string) => {
    if (!line.startsWith('data:')) return
    const delta = textOf(JSON.parse(line.slice(5)) as GeminiResponse)
    if (delta) {
      full += delta
      onDelta(delta)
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
  return full
}
