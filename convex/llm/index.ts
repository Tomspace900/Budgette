import { createGeminiAdapter } from './gemini'
import { createOpenAiAdapter } from './openaiCompat'
import type { LlmAdapter, LlmConfig } from './types'

export * from './config'
export * from './types'

export function createLlmAdapter(config: LlmConfig): LlmAdapter {
  return config.provider === 'openai' ? createOpenAiAdapter(config) : createGeminiAdapter(config)
}
