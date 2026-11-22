import { describe, expect, it } from 'vitest'
import {
  createLlmAdapter,
  resolveBaseUrl,
  resolveChatThinking,
  resolveLlmConfig,
  resolveLlmStatus,
  resolveModels,
  resolveProvider,
} from './index'
import { normalizeJsonSchema } from './openaiCompat'

function streamResponse(chunks: string[]): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        const enc = new TextEncoder()
        for (const c of chunks) controller.enqueue(enc.encode(c))
        controller.close()
      },
    }),
  )
}

describe('résolution de configuration LLM', () => {
  it('utilise Gemini par défaut avec rétrocompatibilité GEMINI_*', () => {
    const env = {
      GEMINI_API_KEY: 'g-key',
      GEMINI_CHAT_MODEL: 'g-chat',
      GEMINI_CLASSIFY_MODEL: 'g-classify',
      GEMINI_FALLBACK_MODEL: 'g-fallback',
      GEMINI_CHAT_THINKING: 'medium',
    }
    expect(resolveProvider(env)).toBe('gemini')
    expect(resolveModels(env)).toEqual({ chat: 'g-chat', classify: 'g-classify', fallback: 'g-fallback' })
    expect(resolveChatThinking(env)).toBe('medium')
    expect(resolveLlmStatus(env)).toEqual({
      provider: 'gemini',
      configured: true,
      chatModel: 'g-chat',
      classifyModel: 'g-classify',
    })
    expect(resolveLlmConfig('chat', env)).toMatchObject({
      provider: 'gemini',
      apiKey: 'g-key',
      model: 'g-chat',
      thinking: 'medium',
    })
  })

  it('résout le fournisseur OpenAI-compatible avec AI_*', () => {
    const env = {
      AI_PROVIDER: 'openai',
      AI_API_KEY: 'sk-test',
      AI_BASE_URL: 'http://localhost:11434/v1/',
      AI_CHAT_MODEL: 'qwen2.5',
      AI_CLASSIFY_MODEL: 'qwen2.5-mini',
      AI_FALLBACK_MODEL: 'llama3.2',
    }
    expect(resolveProvider(env)).toBe('openai')
    expect(resolveBaseUrl(env)).toBe('http://localhost:11434/v1')
    expect(resolveLlmStatus(env)).toEqual({
      provider: 'openai',
      configured: true,
      chatModel: 'qwen2.5',
      classifyModel: 'qwen2.5-mini',
    })
    expect(resolveLlmConfig('classify', env)).toEqual({
      provider: 'openai',
      apiKey: 'sk-test',
      model: 'qwen2.5-mini',
      baseUrl: 'http://localhost:11434/v1',
      thinking: undefined,
    })
  })

  it('signale la bonne variable manquante selon le fournisseur', () => {
    expect(() => resolveLlmConfig('chat', {})).toThrow('GEMINI_API_KEY')
    expect(() => resolveLlmConfig('chat', { AI_PROVIDER: 'openai' })).toThrow('AI_API_KEY')
  })
})

describe('adaptateur Gemini', () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

  it('envoie la clé en en-tête, le schéma JSON et lit usageMetadata', async () => {
    let seen: { url: string; init: RequestInit } | undefined
    const fetchMock: typeof fetch = async (url, init) => {
      seen = { url: String(url), init: init! }
      return ok({
        candidates: [{ content: { parts: [{ text: '[{"ref":"t0"}]' }] } }],
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 45 },
      })
    }
    const adapter = createLlmAdapter({
      provider: 'gemini',
      apiKey: 'k',
      model: 'gemini-3.5-flash-lite',
      fetch: fetchMock,
    })
    const result = await adapter.completeJson({
      system: 's',
      prompt: 'p',
      schema: { type: 'ARRAY' },
    })
    expect(result).toEqual({
      data: [{ ref: 't0' }],
      usage: { inputTokens: 120, outputTokens: 45 },
    })
    expect(seen!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    expect(seen!.url).not.toContain('k=')
    expect((seen!.init.headers as Record<string, string>)['x-goog-api-key']).toBe('k')
    expect(JSON.parse(seen!.init.body as string).generationConfig).toMatchObject({
      responseMimeType: 'application/json',
      responseSchema: { type: 'ARRAY' },
    })
  })

  it('traduit les erreurs HTTP, réseau et JSON invalide', async () => {
    const failing = (status: number, message: string): typeof fetch => async () =>
      new Response(JSON.stringify({ error: { message } }), { status })
    await expect(
      createLlmAdapter({ provider: 'gemini', apiKey: 'k', model: 'm', fetch: failing(404, 'not found') }).checkModel(),
    ).rejects.toThrow('Modèle « m » introuvable')
    await expect(
      createLlmAdapter({ provider: 'gemini', apiKey: 'k', model: 'm', fetch: failing(400, 'API key not valid') }).checkModel(),
    ).rejects.toThrow('Clé API Gemini invalide.')
    await expect(
      createLlmAdapter({ provider: 'gemini', apiKey: 'k', model: 'm', fetch: failing(429, 'quota') }).checkModel(),
    ).rejects.toThrow('Quota Gemini atteint')
    await expect(
      createLlmAdapter({
        provider: 'gemini',
        apiKey: 'k',
        model: 'm',
        fetch: async () => {
          throw new TypeError('network')
        },
      }).checkModel(),
    ).rejects.toThrow('injoignable')
    await expect(
      createLlmAdapter({
        provider: 'gemini',
        apiKey: 'k',
        model: 'm',
        fetch: async () => ok({ candidates: [{ content: { parts: [{ text: 'pas du json' }] } }] }),
      }).completeJson({ system: '', prompt: '', schema: {} }),
    ).rejects.toThrow('JSON valide')
  })

  it('assemble un flux SSE découpé au milieu des lignes et lit les tokens', async () => {
    const event = (text: string, usage?: { promptTokenCount: number; candidatesTokenCount: number }) =>
      `data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text }] } }],
        ...(usage ? { usageMetadata: usage } : {}),
      })}\r\n\r\n`
    const payload = event('Bon') + event('jour') + event(' Camille', { promptTokenCount: 80, candidatesTokenCount: 12 })
    const chunks = [payload.slice(0, 30), payload.slice(30, 95), payload.slice(95)]
    const deltas: string[] = []
    const result = await createLlmAdapter({
      provider: 'gemini',
      apiKey: 'k',
      model: 'm',
      fetch: async () => streamResponse(chunks),
    }).streamChat({ system: 's', messages: [{ role: 'user', text: 'salut' }] }, (d) => deltas.push(d))
    expect(result).toEqual({
      text: 'Bonjour Camille',
      usage: { inputTokens: 80, outputTokens: 12 },
    })
    expect(deltas).toEqual(['Bon', 'jour', ' Camille'])
  })

  it('demande le niveau de réflexion et réessaie sans si le modèle le refuse', async () => {
    const bodies: Record<string, unknown>[] = []
    const fetchMock: typeof fetch = async (_url, init) => {
      const body = JSON.parse(init!.body as string)
      bodies.push(body)
      if (body.generationConfig) {
        return new Response(JSON.stringify({ error: { message: 'thinking_level is not supported' } }), { status: 400 })
      }
      return new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })}\n\n`)
    }
    const result = await createLlmAdapter({
      provider: 'gemini',
      apiKey: 'k',
      model: 'm',
      thinking: 'high',
      fetch: fetchMock,
    }).streamChat({ system: 's', messages: [{ role: 'user', text: 'q' }] }, () => {})
    expect(result.text).toBe('ok')
    expect(bodies[0].generationConfig).toEqual({ thinkingConfig: { thinkingLevel: 'high' } })
    expect(bodies[1]).not.toHaveProperty('generationConfig')
  })

  it("exécute les appels d'outils, renvoie thoughtSignature et additionne l'usage", async () => {
    const sse = (parts: unknown[], usage: { promptTokenCount: number; candidatesTokenCount: number }) =>
      new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts } }], usageMetadata: usage })}\n\n`)
    const bodies: { contents: { role: string; parts: Record<string, unknown>[] }[]; tools?: unknown }[] = []
    const replies = [
      sse([{ functionCall: { name: 'compter', args: { n: [1, 2] } }, thoughtSignature: 'sig' }], {
        promptTokenCount: 50,
        candidatesTokenCount: 10,
      }),
      sse([{ text: 'Réflexion', thought: true }, { text: 'Total : 3' }], {
        promptTokenCount: 70,
        candidatesTokenCount: 15,
      }),
    ]
    const fetchMock: typeof fetch = async (_url, init) => {
      bodies.push(JSON.parse(init!.body as string))
      return replies.shift()!
    }
    const calls: unknown[] = []
    const result = await createLlmAdapter({
      provider: 'gemini',
      apiKey: 'k',
      model: 'm',
      fetch: fetchMock,
    }).streamChat(
      {
        system: 's',
        messages: [{ role: 'user', text: 'combien ?' }],
        tools: [{ name: 'compter', description: 'd', parameters: {} }],
        onToolCall: (call) => {
          calls.push(call)
          return { total: 3 }
        },
      },
      () => {},
    )
    expect(result).toEqual({
      text: 'Total : 3',
      usage: { inputTokens: 120, outputTokens: 25 },
    })
    expect(calls).toEqual([{ name: 'compter', args: { n: [1, 2] } }])
    expect(bodies[0].tools).toEqual([{ functionDeclarations: [{ name: 'compter', description: 'd', parameters: {} }] }])
    expect(bodies[1].contents.slice(1)).toEqual([
      { role: 'model', parts: [{ functionCall: { name: 'compter', args: { n: [1, 2] } }, thoughtSignature: 'sig' }] },
      { role: 'user', parts: [{ functionResponse: { name: 'compter', response: { resultat: { total: 3 } } } }] },
    ])
  })
})

describe('adaptateur OpenAI-compatible', () => {
  it('normalise récursivement les types de schéma Gemini en minuscules', () => {
    expect(
      normalizeJsonSchema({
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            ref: { type: 'STRING' },
            mois: { type: 'INTEGER' },
            flag: { type: 'BOOLEAN' },
          },
          required: ['ref'],
        },
      }),
    ).toEqual({
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ref: { type: 'string' },
          mois: { type: 'integer' },
          flag: { type: 'boolean' },
        },
        required: ['ref'],
      },
    })
  })

  it('enveloppe et déballe automatiquement un schéma racine ARRAY et lit usage', async () => {
    let seen: { url: string; headers: Headers; body: Record<string, unknown> } | undefined
    const fetchMock: typeof fetch = async (url, init) => {
      seen = {
        url: String(url),
        headers: new Headers(init?.headers),
        body: JSON.parse(init!.body as string),
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ items: [{ ref: 'o0', category: 'outings' }] }) } }],
          usage: { prompt_tokens: 210, completion_tokens: 33 },
        }),
      )
    }
    const adapter = createLlmAdapter({
      provider: 'openai',
      apiKey: 'sk-123',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'gpt-4.1-mini',
      fetch: fetchMock,
    })
    const result = await adapter.completeJson({
      system: 'sys',
      prompt: 'usr',
      schema: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { ref: { type: 'STRING' }, category: { type: 'STRING' } },
          required: ['ref', 'category'],
        },
      },
    })
    expect(result).toEqual({
      data: [{ ref: 'o0', category: 'outings' }],
      usage: { inputTokens: 210, outputTokens: 33 },
    })
    expect(seen!.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(seen!.headers.get('authorization')).toBe('Bearer sk-123')
    expect(seen!.body.response_format).toEqual({
      type: 'json_schema',
      json_schema: {
        name: 'response',
        schema: {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: { ref: { type: 'string' }, category: { type: 'string' } },
                required: ['ref', 'category'],
              },
            },
          },
          required: ['items'],
          additionalProperties: false,
        },
      },
    })
  })

  it('traduit les erreurs HTTP et réseau sur checkModel et completeJson', async () => {
    const failing = (status: number, message: string): typeof fetch => async () =>
      new Response(JSON.stringify({ error: { message } }), { status })
    await expect(
      createLlmAdapter({ provider: 'openai', apiKey: 'k', model: 'gpt-x', fetch: failing(401, 'bad key') }).checkModel(),
    ).rejects.toThrow('Clé API refusée.')
    await expect(
      createLlmAdapter({ provider: 'openai', apiKey: 'k', model: 'gpt-x', fetch: failing(404, 'missing') }).checkModel(),
    ).rejects.toThrow('Modèle « gpt-x » introuvable')
    await expect(
      createLlmAdapter({ provider: 'openai', apiKey: 'k', model: 'gpt-x', fetch: failing(429, 'rate') }).checkModel(),
    ).rejects.toThrow('Quota API atteint')
    await expect(
      createLlmAdapter({
        provider: 'openai',
        apiKey: 'k',
        model: 'gpt-x',
        fetch: async () => {
          throw new TypeError('offline')
        },
      }).checkModel(),
    ).rejects.toThrow('injoignable')
  })

  it('lit un flux SSE fragmenté avec stream_options.include_usage et outils multi-tours', async () => {
    const bodies: Record<string, unknown>[] = []
    const round1 = [
      `data: ${JSON.stringify({
        choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'comp', arguments: '{"n":' } }] } }],
      })}\n\n`,
      `data: ${JSON.stringify({
        choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'ter', arguments: '[1,2]}' } }] } }],
      })}\n\n`,
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 90, completion_tokens: 14 } })}\n\n`,
      'data: [DONE]\n\n',
    ].join('')
    const round2 = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'Total : ' } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: '3' } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 110, completion_tokens: 8 } })}\n\n`,
      'data: [DONE]\n\n',
    ].join('')
    const responses = [
      streamResponse([round1.slice(0, 50), round1.slice(50, 140), round1.slice(140)]),
      streamResponse([round2.slice(0, 40), round2.slice(40)]),
    ]
    const fetchMock: typeof fetch = async (_url, init) => {
      bodies.push(JSON.parse(init!.body as string))
      return responses.shift()!
    }
    const calls: unknown[] = []
    const deltas: string[] = []
    const result = await createLlmAdapter({
      provider: 'openai',
      apiKey: 'sk-test',
      model: 'gpt-4.1-mini',
      fetch: fetchMock,
    }).streamChat(
      {
        system: 'sys',
        messages: [{ role: 'user', text: 'combien ?' }],
        tools: [
          {
            name: 'compter',
            description: 'compte',
            parameters: { type: 'OBJECT', properties: { n: { type: 'ARRAY', items: { type: 'INTEGER' } } } },
          },
        ],
        onToolCall: (call) => {
          calls.push(call)
          return { total: 3 }
        },
      },
      (d) => deltas.push(d),
    )

    expect(result).toEqual({
      text: 'Total : 3',
      usage: { inputTokens: 200, outputTokens: 22 },
    })
    expect(deltas).toEqual(['Total : ', '3'])
    expect(calls).toEqual([{ name: 'compter', args: { n: [1, 2] } }])
    expect(bodies[0].stream_options).toEqual({ include_usage: true })
    expect(bodies[0].tools).toEqual([
      {
        type: 'function',
        function: {
          name: 'compter',
          description: 'compte',
          parameters: { type: 'object', properties: { n: { type: 'array', items: { type: 'integer' } } } },
        },
      },
    ])
    expect((bodies[1].messages as unknown[]).slice(2)).toEqual([
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'compter', arguments: '{"n":[1,2]}' } }],
      },
      { role: 'tool', tool_call_id: 'call_1', content: '{"total":3}' },
    ])
  })
})
