import type { LlmConfig, LlmProviderId, ThinkingLevel } from './types'

export type EnvMap = Record<string, string | undefined>

export interface LlmModels {
  chat: string
  classify: string
  fallback: string
}

export interface LlmStatus {
  provider: LlmProviderId
  configured: boolean
  chatModel: string
  classifyModel: string
}

const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1'

export function resolveProvider(env: EnvMap = process.env): LlmProviderId {
  return env.AI_PROVIDER?.trim().toLowerCase() === 'openai' ? 'openai' : 'gemini'
}

/**
 * Modèles utilisés ; chacun se remplace par une variable d'environnement du déploiement.
 * Par défaut sur Gemini : discussion sur Hydrogen, classement et nommage sur Flash, secours sur
 * Flash-Lite. Sur OpenAI-compatible : variables `AI_*_MODEL` avec valeurs par défaut légères.
 */
export function resolveModels(env: EnvMap = process.env): LlmModels {
  const provider = resolveProvider(env)
  if (provider === 'openai') {
    const chat = env.AI_CHAT_MODEL?.trim() || 'gpt-4.1-mini'
    const classify = env.AI_CLASSIFY_MODEL?.trim() || chat
    const fallback = env.AI_FALLBACK_MODEL?.trim() || 'gpt-4.1-nano'
    return { chat, classify, fallback }
  }
  return {
    chat: env.AI_CHAT_MODEL?.trim() || env.GEMINI_CHAT_MODEL?.trim() || 'gemini-4-hydrogen',
    classify: env.AI_CLASSIFY_MODEL?.trim() || env.GEMINI_CLASSIFY_MODEL?.trim() || 'gemini-3.8-flash',
    fallback: env.AI_FALLBACK_MODEL?.trim() || env.GEMINI_FALLBACK_MODEL?.trim() || 'gemini-3.5-flash-lite',
  }
}

/** Réflexion du copilote : « high » par défaut, la justesse des chiffres passant avant la vitesse. */
export function resolveChatThinking(env: EnvMap = process.env): ThinkingLevel {
  const level = env.GEMINI_CHAT_THINKING?.trim()
  return level === 'low' || level === 'medium' ? level : 'high'
}

export function resolveApiKey(env: EnvMap = process.env): string | undefined {
  const provider = resolveProvider(env)
  if (provider === 'openai') return env.AI_API_KEY?.trim() || undefined
  return env.GEMINI_API_KEY?.trim() || env.AI_API_KEY?.trim() || undefined
}

export function resolveBaseUrl(env: EnvMap = process.env): string | undefined {
  if (resolveProvider(env) !== 'openai') return undefined
  return (env.AI_BASE_URL?.trim() || DEFAULT_OPENAI_BASE_URL).replace(/\/+$/, '')
}

export function missingApiKeyMessage(provider: LlmProviderId): string {
  return provider === 'openai'
    ? "Le fournisseur OpenAI n'est pas configuré : la variable AI_API_KEY manque."
    : "Gemini n'est pas configuré : la variable GEMINI_API_KEY manque."
}

export function resolveLlmStatus(env: EnvMap = process.env): LlmStatus {
  const provider = resolveProvider(env)
  const { chat, classify } = resolveModels(env)
  return {
    provider,
    configured: Boolean(resolveApiKey(env)),
    chatModel: chat,
    classifyModel: classify,
  }
}

export function resolveLlmConfigForModel(
  model: string,
  options: { thinking?: ThinkingLevel; env?: EnvMap } = {},
): LlmConfig {
  const env = options.env ?? process.env
  const provider = resolveProvider(env)
  const apiKey = resolveApiKey(env)
  if (!apiKey) throw new Error(missingApiKeyMessage(provider))
  return {
    provider,
    apiKey,
    model,
    baseUrl: resolveBaseUrl(env),
    thinking: provider === 'gemini' ? options.thinking : undefined,
  }
}

export function resolveLlmConfig(
  role: 'chat' | 'classify' | 'fallback',
  env: EnvMap = process.env,
): LlmConfig {
  const models = resolveModels(env)
  return resolveLlmConfigForModel(models[role], {
    thinking: role === 'chat' || role === 'fallback' ? resolveChatThinking(env) : undefined,
    env,
  })
}
