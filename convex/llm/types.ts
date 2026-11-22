export type LlmProviderId = 'gemini' | 'openai'

export type ThinkingLevel = 'low' | 'medium' | 'high'

export interface LlmUsage {
  inputTokens?: number
  outputTokens?: number
}

export interface ChatMessage {
  role: 'user' | 'model'
  text: string
}

/** Outil proposé au modèle, au format des déclarations de fonctions Gemini (normalisé pour OpenAI). */
export interface ToolDeclaration {
  name: string
  description: string
  parameters: unknown
}

export interface ToolCall {
  name: string
  args: Record<string, unknown>
}

export interface LlmConfig {
  provider: LlmProviderId
  apiKey: string
  model: string
  /** URL de base pour le fournisseur OpenAI-compatible (ex. https://api.openai.com/v1). */
  baseUrl?: string
  /** Niveau de réflexion du modèle (Gemini) ; ignoré si le fournisseur ou le modèle le refuse. */
  thinking?: ThinkingLevel
  /** Remplaçable dans les tests. */
  fetch?: typeof fetch
}

export interface CompleteJsonRequest {
  system: string
  prompt: string
  schema: unknown
}

export interface CompleteJsonResult<T> {
  data: T
  usage?: LlmUsage
}

export interface StreamChatRequest {
  system: string
  messages: ChatMessage[]
  tools?: ToolDeclaration[]
  onToolCall?: (call: ToolCall) => unknown
  signal?: AbortSignal
}

export interface StreamChatResult {
  text: string
  usage?: LlmUsage
}

export interface LlmAdapter {
  readonly provider: LlmProviderId
  checkModel(): Promise<void>
  completeJson<T>(request: CompleteJsonRequest): Promise<CompleteJsonResult<T>>
  streamChat(request: StreamChatRequest, onDelta: (text: string) => void): Promise<StreamChatResult>
}

/** Fusionne deux mesures de jetons (ex. plusieurs tours d'appels d'outils). */
export function mergeUsage(a: LlmUsage | undefined, b: LlmUsage | undefined): LlmUsage | undefined {
  if (!a) return b
  if (!b) return a
  const inputTokens =
    a.inputTokens !== undefined || b.inputTokens !== undefined
      ? (a.inputTokens ?? 0) + (b.inputTokens ?? 0)
      : undefined
  const outputTokens =
    a.outputTokens !== undefined || b.outputTokens !== undefined
      ? (a.outputTokens ?? 0) + (b.outputTokens ?? 0)
      : undefined
  if (inputTokens === undefined && outputTokens === undefined) return undefined
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
  }
}
