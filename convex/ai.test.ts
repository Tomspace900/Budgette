/// <reference types="vite/client" />
// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Transaction } from '../src/domain/types'
import { api, internal } from './_generated/api'
import { MAX_LOGS_PER_USER } from './aiLogs'
import schema from './schema'
import { TEST_SETTINGS } from '../src/domain/testSettings'

const modules = import.meta.glob('./**/*.ts')

const tx = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: '2026-09-10',
  date: '2026-09-10',
  budgetMonth: '2026-09',
  amount: -2250,
  kind: 'card',
  flow: 'external',
  label: id,
  rawLabel: id,
  isSalary: false,
  ...over,
})

/** Base du test en cours : ses tâches programmées se terminent avant le test suivant. */
let current: ReturnType<typeof convexTest> | undefined

async function setup() {
  const t = convexTest(schema, modules)
  current = t
  const [ownerId, otherId] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'moi@example.com' }),
    await ctx.db.insert('users', { email: 'autre@example.com' }),
  ])
  const owner = t.withIdentity({ subject: `${ownerId}|session` })
  await owner.mutation(api.ledger.importFile, {
    fileName: 'export.csv',
    bank: 'boursobank',
    accounts: ['bourso'],
    from: '2026-09-01',
    to: '2026-09-30',
    closingBalances: [],
    transactions: [
      tx('cafe', { label: 'Café Dupont', rawLabel: 'CARTE SUMUP *CAFE DUPONT' }),
      tx('kiosque', { label: 'Kiosque Martin', rawLabel: 'CARTE KIOSQUE MARTIN' }),
      tx('retrait', { label: 'Retrait PARIS', rawLabel: 'RETRAIT DAB 09/09/26 PARIS', kind: 'withdrawal' }),
    ],
  })
  return { t, owner, other: t.withIdentity({ subject: `${otherId}|session` }) }
}

/** Faux Gemini : enregistre les appels et répond ce que le test décide. */
function stubGemini(reply: (url: string, body: any) => Response) {
  const calls: { url: string; key: string | null; body: any }[] = []
  vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(init.body as string) : null
    calls.push({ url: String(url), key: new Headers(init?.headers).get('x-goog-api-key'), body })
    return reply(String(url), body)
  })
  return calls
}
const json = (text: string) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }))

beforeEach(() => {
  vi.stubEnv('GEMINI_API_KEY', 'cle-serveur')
  vi.stubEnv('SITE_URL', 'http://localhost:5173')
})
afterEach(async () => {
  // Le nommage de fond, programmé par un import ou un classement, appellerait sinon Gemini
  // pendant le test suivant, dans son faux Gemini.
  const t = current
  current = undefined
  if (t) {
    await vi.waitFor(async () => {
      const jobs = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())
      expect(jobs.filter((j) => j.state.kind === 'pending' || j.state.kind === 'inProgress')).toEqual([])
    })
  }
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('configuration', () => {
  it('indique si la clé est posée, sans jamais la renvoyer', async () => {
    const { owner } = await setup()
    const status = await owner.query(api.ai.status, {})
    expect(status).toEqual({
      provider: 'gemini',
      configured: true,
      chatModel: 'gemini-4-hydrogen',
      classifyModel: 'gemini-3.8-flash',
    })
    expect(JSON.stringify(status)).not.toContain('cle-serveur')
    vi.stubEnv('GEMINI_API_KEY', '')
    expect((await owner.query(api.ai.status, {})).configured).toBe(false)
  })

  it('les modèles se remplacent par variable d\'environnement', async () => {
    const { owner } = await setup()
    vi.stubEnv('GEMINI_CHAT_MODEL', 'autre-modele')
    expect((await owner.query(api.ai.status, {})).chatModel).toBe('autre-modele')
  })
})

describe('classification', () => {
  it('n\'envoie que les opérations sans règle, avec la clé du serveur, et marque le lot comme analysé', async () => {
    const { owner } = await setup()
    // Une règle laisse les retraits en Divers : ils ne partent pas chez Gemini.
    const { assignments: _a, plannedLinks: _p, smoothing: _s, ...stored } = TEST_SETTINGS
    await owner.mutation(api.settings.restore, {
      settings: {
        ...stored,
        ownerNames: stored.ownerNames ?? [],
        accounts: stored.accounts ?? [],
        accountRules: stored.accountRules ?? [],
        categories: stored.categories.map((c) => ({ ...c, nature: c.nature ?? 'expense' })),
        envelopes: stored.envelopes ?? [],
        incomes: stored.incomes ?? [],
        savingsGoals: stored.savingsGoals ?? [],
      },
    })
    const calls = stubGemini(() =>
      json(JSON.stringify([
        { ref: 'o0', category: 'outings', line: 'none', reason: 'Restaurant' },
        { ref: 'o1', category: 'none', line: 'none', reason: 'inconnu' },
      ])),
    )
    const result = await owner.action(api.ai.classify, { month: '2026-09', allowNewCategories: false })
    // Un avis par opération analysée, y compris celle que Gemini laisse en Divers.
    expect(result.suggestions).toEqual([
      { transactionId: 'cafe', categoryId: 'outings', reason: 'Restaurant' },
      { transactionId: 'kiosque', categoryId: 'misc', confidence: 0, reason: 'inconnu' },
    ])

    expect(calls).toHaveLength(1)
    expect(calls[0].key).toBe('cle-serveur')
    expect(calls[0].url).toContain('gemini-3.8-flash:generateContent')
    const prompt = calls[0].body.contents[0].parts[0].text as string
    expect(prompt).toContain('CAFE DUPONT')
    expect(prompt).not.toContain('Retrait PARIS')
    expect(prompt).toContain('« RETRAIT DAB » → misc')
  })

  it('envoie l’historique des libellés, même accentués', async () => {
    const { owner } = await setup()
    await owner.mutation(api.ledger.importFile, {
      fileName: 'aout.csv',
      bank: 'boursobank',
      accounts: ['bourso'],
      from: '2026-08-01',
      to: '2026-08-31',
      closingBalances: [],
      transactions: [tx('cafe-aout', { date: '2026-08-10', bookedOn: '2026-08-10', budgetMonth: '2026-08', label: 'Café Dupont', rawLabel: 'CARTE SUMUP *CAFE DUPONT' })],
    })
    await owner.mutation(api.annotations.assign, { txId: 'cafe-aout', categoryId: 'outings' })
    const calls = stubGemini(() => json('[]'))
    await owner.action(api.ai.classify, { month: '2026-09', allowNewCategories: false })
    expect(calls[0].body.contents[0].parts[0].text).toContain('"historique":"outings ×1"')
  })

  it('redemande une fois les opérations que Gemini a oubliées', async () => {
    const { owner } = await setup()
    const replies = [
      [{ ref: 'o0', category: 'outings', line: 'none', nom: 'Café Dupont', description: '' }],
      [{ ref: 'o0', category: 'shopping', line: 'none', nom: 'Kiosque Martin', description: '' }],
    ]
    const calls = stubGemini(() => json(JSON.stringify(replies.shift() ?? [])))
    const result = await owner.action(api.ai.classify, { month: '2026-09', allowNewCategories: false })
    expect(calls).toHaveLength(2)
    expect(result.suggestions.map((s) => [s.transactionId, s.categoryId])).toEqual([
      ['cafe', 'outings'],
      ['kiosque', 'shopping'],
      ['retrait', 'misc'],
    ])
  })

  it("une erreur Gemini remonte lisiblement et n'écrit rien", async () => {
    const { owner } = await setup()
    stubGemini(() => new Response(JSON.stringify({ error: { message: 'quota' } }), { status: 429 }))
    await expect(owner.action(api.ai.classify, { month: '2026-09', allowNewCategories: false })).rejects.toThrow('Quota Gemini atteint')
    expect(await owner.query(api.annotations.list, {})).toEqual([])
  })

  it('sans clé, explique quoi configurer', async () => {
    const { owner } = await setup()
    vi.stubEnv('GEMINI_API_KEY', '')
    await expect(owner.action(api.ai.classify, { month: '2026-09', allowNewCategories: false })).rejects.toThrow('GEMINI_API_KEY')
  })

  it('refuse un autre compte', async () => {
    const { other } = await setup()
    const calls = stubGemini(() => json('[]'))
    await expect(other.action(api.ai.classify, { month: '2026-09', allowNewCategories: false })).rejects.toThrow('Accès refusé')
    expect(calls).toEqual([])
  })
})

describe('copilote', () => {
  const sse = (...texts: string[]) =>
    new Response(texts.map((t) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] })}\r\n\r\n`).join(''))
  const ask = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })

  it('répond en flux, avec le contexte du serveur, et enregistre la conversation', async () => {
    const { t, owner } = await setup()
    const calls = stubGemini(() => sse('Le coussin ', 'est entamé.'))
    const response = await owner.fetch('/api/chat', ask({ question: 'Où en suis-je ?', month: '2026-09', today: '2026-09-30' }))
    expect(response.status).toBe(200)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173')
    expect(await response.text()).toBe('Le coussin est entamé.')

    expect(calls[0].url).toContain('gemini-4-hydrogen:streamGenerateContent')
    expect(calls[0].body.systemInstruction.parts[0].text).toContain('Café Dupont | -22.50')
    expect(calls[0].body.contents).toEqual([{ role: 'user', parts: [{ text: 'Où en suis-je ?' }] }])
    await vi.waitFor(async () =>
      expect(await owner.query(api.chat.list, {})).toEqual([
        { role: 'user', text: 'Où en suis-je ?' },
        { role: 'model', text: 'Le coussin est entamé.' },
      ]),
    )
    await owner.mutation(api.chat.clear, {})
    expect(await owner.query(api.chat.list, {})).toEqual([])
    // L'ancienne conversation est archivée, pas effacée.
    expect((await t.run((ctx) => ctx.db.query('messages').collect())).map((m) => m.archived)).toEqual([true, true])
  })

  it('propose des modifications vérifiées en carte, sans rien appliquer', async () => {
    const { owner } = await setup()
    const parts = (list: unknown[]) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: list } }] })}\r\n\r\n`)
    const replies = [
      parts([{ functionCall: { name: 'proposer_modifications', args: { titre: 'Café en sorties', operations: [{ numero: 1, categorie: 'outings', libelle: 'Café Dupont' }, { numero: 7, categorie: 'outings' }] } } }]),
      parts([{ text: "C'est prêt, applique la carte." }]),
    ]
    const calls = stubGemini(() => replies.shift()!)
    const response = await owner.fetch('/api/chat', ask({ question: 'Mets le café en sorties', month: '2026-09', today: '2026-09-30' }))
    const text = await response.text()
    expect(text).toContain("C'est prêt, applique la carte.")
    expect(text).toContain('```modifications Café en sorties\n{"month":"2026-09","operations":[{"ref":')
    expect(text).toContain('"categoryId":"outings","label":"Café Dupont"}')
    // Le modèle reçoit le résultat de la vérification, erreurs comprises.
    const toolResponse = calls[1].body.contents.at(-1).parts[0].functionResponse.response.resultat
    expect(toolResponse).toMatchObject({ pret: 1, erreurs: ['Opération #7 inconnue.'] })
    expect(calls[0].body.tools[0].functionDeclarations.map((d: { name: string }) => d.name)).toEqual(['selectionner_operations', 'proposer_modifications'])
    // Rien n'est appliqué par le serveur.
    expect(await owner.query(api.annotations.list, {})).toEqual([])
  })

  it('refuse un visiteur, un autre compte et une demande mal formée', async () => {
    const { t, owner, other } = await setup()
    const calls = stubGemini(() => sse('x'))
    const body = { question: 'Bonjour', month: '2026-09', today: '2026-09-30' }
    expect((await t.fetch('/api/chat', ask(body))).status).toBe(403)
    expect((await other.fetch('/api/chat', ask(body))).status).toBe(403)
    expect((await owner.fetch('/api/chat', ask({ ...body, month: 'septembre' }))).status).toBe(400)
    expect((await owner.fetch('/api/chat', ask({ ...body, question: '  ' }))).status).toBe(400)
    expect(calls).toEqual([])
    expect(await owner.query(api.chat.list, {})).toEqual([])
  })

  it("passe au modèle de secours quand celui du chat est saturé", async () => {
    const { owner } = await setup()
    const calls = stubGemini((url) =>
      url.includes('gemini-4-hydrogen:')
        ? new Response(JSON.stringify({ error: { message: 'The model is overloaded.' } }), { status: 503 })
        : sse('Réponse de secours.'),
    )
    const response = await owner.fetch('/api/chat', ask({ question: 'Bonjour', month: '2026-09', today: '2026-09-30' }))
    expect(await response.text()).toBe('Réponse de secours.')
    expect(calls.map((c) => c.url.split('/models/')[1])).toEqual([
      'gemini-4-hydrogen:streamGenerateContent?alt=sse',
      'gemini-3.5-flash-lite:streamGenerateContent?alt=sse',
    ])
  })

  it("accepte l'adresse du site avec ou sans www", async () => {
    vi.stubEnv('SITE_URL', 'https://budget.example.fr')
    const { owner } = await setup()
    stubGemini(() => sse('ok'))
    const from = (origin: string) =>
      owner.fetch('/api/chat', {
        ...ask({ question: 'Bonjour', month: '2026-09', today: '2026-09-30' }),
        headers: { 'Content-Type': 'application/json', Origin: origin },
      })
    const www = await from('https://www.budget.example.fr')
    expect(www.headers.get('Access-Control-Allow-Origin')).toBe('https://www.budget.example.fr')
    const other = await from('https://ailleurs.example')
    expect(other.headers.get('Access-Control-Allow-Origin')).toBe('https://budget.example.fr')
  })
})

describe('journal des appels IA (aiCallLogs)', () => {
  it('enregistre les appels classify, test et chat (primaire + secours) avec tokens et erreurs', async () => {
    const { owner, other } = await setup()

    // 1. Classify avec usageMetadata
    stubGemini(() =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify([
                      { ref: 'o0', category: 'outings', line: 'none', reason: 'Café' },
                      { ref: 'o1', category: 'shopping', line: 'none', reason: 'Kiosque' },
                      { ref: 'o2', category: 'misc', line: 'none', reason: 'Retrait' },
                    ]),
                  },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 40 },
        }),
      ),
    )
    await owner.action(api.ai.classify, { month: '2026-09', allowNewCategories: false })

    // 2. Test connexion
    stubGemini(() => new Response('{}', { status: 200 }))
    const testRes = await owner.action(api.ai.test, {})
    expect(testRes.ok).toBe(true)

    // 3. Chat : primaire en erreur 503 puis secours ok
    stubGemini((url) =>
      url.includes('gemini-4-hydrogen:')
        ? new Response(JSON.stringify({ error: { message: 'overloaded' } }), { status: 503 })
        : new Response(
            `data: ${JSON.stringify({
              candidates: [{ content: { parts: [{ text: 'Secours' }] } }],
              usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 12 },
            })}\r\n\r\n`,
          ),
    )
    const chatRes = await owner.fetch('/api/chat', {
      method: 'POST',
      body: JSON.stringify({ question: 'Salut', month: '2026-09', today: '2026-09-30' }),
      headers: { 'Content-Type': 'application/json' },
    })
    expect(await chatRes.text()).toBe('Secours')

    await vi.waitFor(async () => {
      const logs = await owner.query(api.aiLogs.list, { limit: 20 })
      const summary = logs.map((l) => ({
        kind: l.kind,
        provider: l.provider,
        model: l.model,
        status: l.status,
        inputTokens: l.inputTokens,
        outputTokens: l.outputTokens,
      }))
      expect(summary).toContainEqual({
        kind: 'classify',
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        status: 'ok',
        inputTokens: 300,
        outputTokens: 40,
      })
      expect(summary).toContainEqual({
        kind: 'chat',
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        status: 'error',
        inputTokens: undefined,
        outputTokens: undefined,
      })
      expect(summary).toContainEqual({
        kind: 'chat',
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        status: 'ok',
        inputTokens: 150,
        outputTokens: 12,
      })
      expect(summary.filter((l) => l.kind === 'test')).toHaveLength(3)
    })

    // Un autre compte n'a pas accès au journal.
    await expect(other.query(api.aiLogs.list, {})).rejects.toThrow('Accès refusé')
  })

  it('tronque et nettoie les erreurs et purge au-delà de 500 entrées par utilisateur', async () => {
    const { t, owner } = await setup()
    const userId = await t.run(async (ctx) => (await ctx.db.query('users').first())!._id)

    // Pré-remplit 500 entrées anciennes puis insère 2 nouvelles dont une erreur avec secret et > 300 car.
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_LOGS_PER_USER; i++) {
        await ctx.db.insert('aiCallLogs', {
          userId,
          kind: 'test',
          provider: 'gemini',
          model: 'm',
          status: 'ok',
          durationMs: 10,
          createdAt: 1000 + i,
        })
      }
    })

    const longError = `Erreur Bearer secret-token-123 AIzaSyABCDEFGHIJKLMN ${'x'.repeat(400)}`
    await t.mutation(internal.aiLogs.record, {
      userId,
      kind: 'chat',
      provider: 'openai',
      model: 'gpt-4.1-mini',
      status: 'error',
      durationMs: 42,
      error: longError,
      createdAt: 9000,
    })

    const total = await t.run(async (ctx) => (await ctx.db.query('aiCallLogs').collect()).length)
    expect(total).toBe(MAX_LOGS_PER_USER)

    const latest = await owner.query(api.aiLogs.list, { limit: 1 })
    expect(latest).toHaveLength(1)
    expect(latest[0].createdAt).toBe(9000)
    expect(latest[0].error).toBeDefined()
    expect(latest[0].error!.length).toBeLessThanOrEqual(300)
    expect(latest[0].error).not.toContain('secret-token-123')
    expect(latest[0].error).not.toContain('AIzaSyABCDEFGHIJKLMN')
  })
})
