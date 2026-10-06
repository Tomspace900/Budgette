import { describe, expect, it } from 'vitest'
import { resolveCategory } from '../settings'
import type { Transaction } from '../types'
import {
  buildClassifyPrompt,
  classificationCandidates,
  classifySystem,
  dropRareNewCategories,
  merchantGroups,
  parseClassification,
} from './classify'
import { buildChatContext } from './context'
import { checkModel, generateJson, streamChat } from './gemini'
import { indexByRef, parseChart, parseRefs, txRef } from './refs'
import { selectionBlock, summarizeSelection } from './selection'
import { TEST_SETTINGS } from '../testSettings'

const tx = (id: string, over: Partial<Transaction>): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: '2026-09-10',
  date: '2026-09-10',
  budgetMonth: '2026-09',
  amount: -1000,
  kind: 'card',
  flow: 'external',
  label: id,
  rawLabel: id,
  isSalary: false,
  ...over,
})

const all = [
  tx('cafe', { rawLabel: 'CARTE 03/09/26 SUMUP *CAFE DUPONT', label: 'Café Dupont', amount: -4689 }),
  tx('bouygues', { rawLabel: 'PRLV SEPA BOUYGUES TELECOM', label: 'Bouygues Telecom' }),
  tx('bar', { account: 'tr', label: 'LE COMPTOIR', rawLabel: 'LE COMPTOIR', mcc: '7399' }),
  tx('carrefour', { account: 'tr', label: 'CARREFOUR', rawLabel: 'CARREFOUR', mcc: '5411' }),
  tx('salary', { rawLabel: 'VIR ACME', amount: 250000, kind: 'transfer' }),
  tx('internal', { flow: 'internal', kind: 'transfer' }),
]

describe('classification', () => {
  const candidates = classificationCandidates(all, '2026-09', TEST_SETTINGS)

  it('ne retient que les opérations sans règle ni choix manuel', () => {
    expect(candidates.map((t) => t.id)).toEqual(['cafe', 'bar', 'carrefour'])
    const manual = { ...TEST_SETTINGS, assignments: { cafe: 'outings' } }
    expect(classificationCandidates(all, '2026-09', manual).map((t) => t.id)).toEqual(['bar', 'carrefour'])
  })

  it('une dépense exceptionnelle garde sa catégorie dans le contexte du copilote', () => {
    const context = buildChatContext(all, '2026-09', TEST_SETTINGS, new Set(['bouygues']), '2026-09-30').system
    expect(context).toContain('Bouygues Telecom | -10.00 | Abonnements et télécoms (exceptionnelle, hors budget)')
  })

  it('soumet chaque marchand une fois, avec ses indices et les marchands déjà classés', () => {
    const again = tx('cafe2', { rawLabel: 'CARTE 17/09/26 SUMUP *CAFE DUPONT', label: 'CAFÉ DUPONT ', amount: -320, bankCategory: 'Restaurants, bars', bankParentCategory: 'Loisirs' })
    expect(merchantGroups([all[0], all[2], again]).map((g) => g.map((t) => t.id))).toEqual([['cafe', 'cafe2'], ['bar']])
    const settings = { ...TEST_SETTINGS, rules: [{ id: 'm1', merchant: 'Le Perchoir', categoryId: 'outings' }, ...TEST_SETTINGS.rules] }
    const prompt = buildClassifyPrompt([all[0], all[2], again], settings)
    expect(prompt).toContain("Marchands déjà classés par l'utilisateur : Le Perchoir → outings")
    expect(prompt).toContain('"montants":[-46.89,-3.2]')
    expect(prompt).toContain('"banque":"Loisirs > Restaurants, bars"')
    expect(prompt).toContain('"mcc":"7399"')
    expect(prompt).toContain('"type":"Carte"')
    expect(prompt).not.toContain('Trade Republic')

    const raw = [{ ref: 'm0', category: 'outings', reason: 'Café' }]
    expect(parseClassification(raw, [all[0], all[2], again], settings, false).map((s) => [s.transactionId, s.categoryId])).toEqual([
      ['cafe', 'outings'],
      ['bar', 'misc'],
      ['cafe2', 'outings'],
    ])
  })

  it('classe les opérations suivantes d’un marchand mémorisé, au nom exact seulement', () => {
    const settings = { ...TEST_SETTINGS, rules: [{ id: 'm1', merchant: 'Café Dupont', categoryId: 'outings' }, ...TEST_SETTINGS.rules] }
    const later = tx('later', { label: 'CAFÉ  dupont ', rawLabel: 'X' })
    const other = tx('other', { label: 'Café Dupontel', rawLabel: 'Y' })
    expect(resolveCategory(later, settings)).toMatchObject({ categoryId: 'outings', ruleId: 'm1' })
    expect(resolveCategory(other, settings)?.categoryId).toBe('misc')
    expect(classificationCandidates([later], '2026-09', settings)).toEqual([])
  })

  it("une opération confirmée en Divers n'est plus à classer", () => {
    const settings = { ...TEST_SETTINGS, rules: [{ id: 'm2', merchant: 'Café Dupont', categoryId: 'misc' }, ...TEST_SETTINGS.rules] }
    expect(resolveCategory(all[0], settings)).toMatchObject({ categoryId: 'misc', source: 'rule' })
    expect(classificationCandidates(all, '2026-09', settings).map((t) => t.id)).toEqual(['bar', 'carrefour'])
  })

  it("le prompt n'expose que des références courtes", () => {
    const prompt = buildClassifyPrompt(candidates, TEST_SETTINGS)
    expect(prompt).toContain('"ref":"m0"')
    expect(prompt).toContain('"montants":[-46.89]')
    expect(prompt).toContain('outings = Restos et sorties')
    expect(prompt).toContain('giftsIn = Cadeaux reçus (revenu)')
    expect(prompt).toContain('salary = Salaire (revenu)')
    expect(prompt).toContain('investment = Investissement (épargne, placement)')
    expect(prompt).not.toContain('internal =')
    expect(prompt).not.toContain('Loyer')
    expect(prompt).not.toContain('"id"')
  })

  it('rend un avis par opération envoyée, et laisse en place ce qui est inexploitable', () => {
    const raw = [
      { ref: 'm0', category: 'outings', reason: 'Café de quartier' },
      { ref: 'm0', category: 'shopping', reason: 'doublon ignoré' },
      { ref: 'm1', category: 'rent', reason: "une dépense prévue n'est pas une catégorie" },
      { ref: 'm9', category: 'outings', reason: 'référence inconnue' },
      { ref: 'x', category: 'outings', reason: 'référence mal formée' },
    ]
    expect(parseClassification(raw, candidates, TEST_SETTINGS, true)).toEqual([
      { transactionId: 'cafe', categoryId: 'outings', reason: 'Café de quartier' },
      { transactionId: 'bar', categoryId: 'misc', reason: "une dépense prévue n'est pas une catégorie" },
      { transactionId: 'carrefour', categoryId: 'misc', reason: "Gemini n'a pas répondu pour cette opération." },
    ])
  })

  it('garde la justification quand Gemini ne tranche pas, et signale une absence de réponse', () => {
    const raw = [{ ref: 'm0', category: 'none', reason: 'Libellé tronqué' }]
    expect(parseClassification(raw, candidates, TEST_SETTINGS, true).slice(0, 2)).toEqual([
      { transactionId: 'cafe', categoryId: 'misc', reason: 'Libellé tronqué' },
      { transactionId: 'bar', categoryId: 'misc', reason: "Gemini n'a pas répondu pour cette opération." },
    ])
    expect(parseClassification({ oops: true }, candidates, TEST_SETTINGS, true).map((s) => s.categoryId)).toEqual(['misc', 'misc', 'misc'])
  })
})

describe('nouvelles catégories', () => {
  const candidates = classificationCandidates(all, '2026-09', TEST_SETTINGS).slice(0, 2)
  const raw = [
    { ref: 'm0', category: 'new', newCategory: 'restos et sorties', reason: 'nom déjà pris' },
    { ref: 'm1', category: 'new', newCategory: 'Concerts', reason: 'Bar à concerts' },
  ]

  it('sont proposées si elles sont autorisées ; un nom existant renvoie à la catégorie', () => {
    expect(parseClassification(raw, candidates, TEST_SETTINGS, true)).toEqual([
      { transactionId: 'cafe', categoryId: 'outings', reason: 'nom déjà pris' },
      { transactionId: 'bar', categoryId: null, newCategory: 'Concerts', reason: 'Bar à concerts' },
    ])
  })

  it("laissent l'opération en place quand l'option est désactivée", () => {
    expect(parseClassification(raw, candidates, TEST_SETTINGS, false).map((s) => s.categoryId)).toEqual(['misc', 'misc'])
    expect(classifySystem(false)).toContain('Ne propose jamais de nouvelle catégorie.')
    expect(classifySystem(true)).toContain('au moins deux marchands')
  })

  it('retombent en Divers si elles ne regroupent qu’un marchand', () => {
    const a = { transactionId: 'a', categoryId: null, newCategory: 'Concerts', reason: 'r' }
    const b = { ...a, transactionId: 'b' }
    expect(dropRareNewCategories([a, b], () => 'même salle').map((s) => s.categoryId)).toEqual(['misc', 'misc'])
    expect(dropRareNewCategories([a, b], (id) => id).map((s) => s.categoryId)).toEqual([null, null])
  })

  it("retombent en Divers si elles ne regroupent qu'une opération", () => {
    const one = { transactionId: 'a', categoryId: null, newCategory: 'Concerts', reason: 'r' }
    const existing = { transactionId: 'c', categoryId: 'daily', reason: '' }
    expect(dropRareNewCategories([one, existing])).toEqual([
      { transactionId: 'a', categoryId: 'misc', reason: 'r' },
      existing,
    ])
    const two = [one, { ...one, transactionId: 'b', newCategory: 'concerts' }, existing]
    expect(dropRareNewCategories(two)).toEqual(two)
  })
})

describe('contexte du copilote', () => {
  it("résume l'état du mois et liste les opérations avec leur catégorie", () => {
    const context = buildChatContext(all, '2026-09', TEST_SETTINGS, new Set(), '2026-09-30').system
    expect(context).toContain("Mois affiché dans l'application : Septembre 2026.")
    expect(context).toContain('2026-09-10 jeu | BoursoBank | Café Dupont | -46.89 | Divers (budget quotidien)\n')
    expect(context).toContain('Bouygues Telecom | -10.00 | Abonnements et télécoms (dépense prévue : Box et mobile)')
    expect(context).toContain('- Divers : 66.89')
    expect(context).toContain('| Virement interne')
    expect(context).toContain('- Salaire : 2500.00 / 0.00')
  })

  it('donne les indices du commerce et les mois précédents, mais pas au-delà de douze mois', () => {
    const history = [
      ...all,
      tx('older', { date: '2026-08-15', budgetMonth: '2026-08', label: 'Le Perchoir', mcc: '5813', bankCategory: 'Bars' }),
      tx('ancient', { date: '2025-09-15', budgetMonth: '2025-09', label: 'Trop vieux' }),
    ]
    // Le mois affiché est septembre, mais on est en octobre : l'historique part du mois en cours.
    const settings = { ...TEST_SETTINGS, assignments: { older: 'outings' } }
    const context = buildChatContext(history, '2026-09', settings, new Set(), '2026-10-02').system
    expect(context).toContain('### Septembre 2026 (mois analysé)')
    expect(context).toContain('2026-08-15 sam | BoursoBank | Le Perchoir | -10.00 | Restos et sorties (budget quotidien) | mcc 5813 · Bars')
    expect(context.indexOf('### Septembre 2026')).toBeLessThan(context.indexOf('### Août 2026'))
    expect(context).not.toContain('Trop vieux')
  })
})

describe('blocs du copilote', () => {
  it('numérote les opérations du contexte pour l’outil de sélection', () => {
    expect(txRef('cafe')).toMatch(/^[0-9a-z]{7}$/)
    expect(new Set(all.map((t) => txRef(t.id))).size).toBe(all.length)
    expect(indexByRef(all).get(txRef('bar'))?.id).toBe('bar')
    const { system, rows } = buildChatContext(all, '2026-09', TEST_SETTINGS, new Set(), '2026-09-30')
    const n = rows.findIndex((r) => r.id === 'cafe') + 1
    expect(system).toContain(`#${n} | 2026-09-10 jeu | BoursoBank | Café Dupont`)
    expect(rows[n - 1]).toEqual({ id: 'cafe', date: '2026-09-10', label: 'Café Dupont', amount: -4689 })
  })

  it('compte une sélection à la place du modèle et en fait un bloc stable', () => {
    const rows = [
      { id: 'a', date: '2026-09-25', label: 'LE MIROIR', amount: -1750 },
      { id: 'b', date: '2026-09-22', label: 'ROSA BONHEUR', amount: -1850 },
      { id: 'c', date: '2026-09-28', label: 'SOLUNA', amount: -800 },
    ]
    const summary = summarizeSelection({ title: 'Bars', rows }, [999])
    expect(summary).toMatchObject({ nombre: 3, total: -44, moyenne: -14.67, numerosInconnus: [999] })
    expect(summary.parJour).toEqual({ ven: { nombre: 1, total: -17.5 }, mar: { nombre: 1, total: -18.5 }, lun: { nombre: 1, total: -8 } })
    expect(selectionBlock({ title: 'Bars  de\nseptembre', rows })).toBe(
      `\n\n\`\`\`operations Bars de septembre\n${[txRef('b'), txRef('a'), txRef('c')].join('\n')}\n\`\`\`\n\n`,
    )
  })

  it('lit les références citées, sans doublon', () => {
    expect(parseRefs('abc1234\n  xyz9876\nabc1234\n')).toEqual(['abc1234', 'xyz9876'])
  })

  it('valide les graphiques et écarte les blocs mal formés', () => {
    expect(parseChart('{"type":"pie","title":"T","data":[{"label":"A","value":"12.5"},{"label":3,"value":1}]}')).toEqual({
      type: 'pie',
      title: 'T',
      data: [{ label: 'A', value: 12.5 }],
    })
    expect(parseChart('{"type":"line","data":[{"label":"A","value":1}]}')).toBeNull()
    expect(parseChart('{"type":"bar","data":[]}')).toBeNull()
    expect(parseChart('{"type":"bar","data":[{"lab')).toBeNull()
  })
})

describe('client Gemini', () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

  it('envoie la clé en en-tête et le schéma JSON', async () => {
    let seen: { url: string; init: RequestInit } | undefined
    const fetchMock: typeof fetch = async (url, init) => {
      seen = { url: String(url), init: init! }
      return ok({ candidates: [{ content: { parts: [{ text: '[{"ref":"t0"}]' }] } }] })
    }
    const result = await generateJson({ apiKey: 'k', model: 'gemini-3.5-flash-lite', fetch: fetchMock }, { system: 's', prompt: 'p', schema: { type: 'ARRAY' } })
    expect(result).toEqual([{ ref: 't0' }])
    expect(seen!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    expect(seen!.url).not.toContain('k=')
    expect((seen!.init.headers as Record<string, string>)['x-goog-api-key']).toBe('k')
    expect(JSON.parse(seen!.init.body as string).generationConfig).toMatchObject({ responseMimeType: 'application/json', responseSchema: { type: 'ARRAY' } })
  })

  it('traduit les erreurs', async () => {
    const failing = (status: number, message: string): typeof fetch => async () =>
      new Response(JSON.stringify({ error: { message } }), { status })
    await expect(checkModel({ apiKey: 'k', model: 'm', fetch: failing(404, 'not found') })).rejects.toThrow('Modèle « m » introuvable')
    await expect(checkModel({ apiKey: 'k', model: 'm', fetch: failing(400, 'API key not valid') })).rejects.toThrow('Clé API Gemini invalide.')
    await expect(checkModel({ apiKey: 'k', model: 'm', fetch: async () => { throw new TypeError('network') } })).rejects.toThrow('injoignable')
    await expect(generateJson({ apiKey: 'k', model: 'm', fetch: async () => ok({ candidates: [{ content: { parts: [{ text: 'pas du json' }] } }] }) }, { system: '', prompt: '', schema: {} })).rejects.toThrow('JSON valide')
  })

  it('assemble un flux découpé au milieu des lignes', async () => {
    const event = (text: string) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\r\n\r\n`
    const payload = event('Bon') + event('jour') + event(' Camille')
    const chunks = [payload.slice(0, 30), payload.slice(30, 95), payload.slice(95)]
    const fetchMock: typeof fetch = async () =>
      new Response(new ReadableStream({
        start(controller) {
          for (const c of chunks) controller.enqueue(new TextEncoder().encode(c))
          controller.close()
        },
      }))
    const deltas: string[] = []
    const full = await streamChat({ apiKey: 'k', model: 'm', fetch: fetchMock }, { system: 's', messages: [{ role: 'user', text: 'salut' }] }, (d) => deltas.push(d))
    expect(full).toBe('Bonjour Camille')
    expect(deltas).toEqual(['Bon', 'jour', ' Camille'])
  })

  it('demande le niveau de réflexion, et s’en passe si le modèle le refuse', async () => {
    const bodies: Record<string, unknown>[] = []
    const fetchMock: typeof fetch = async (_url, init) => {
      const body = JSON.parse(init!.body as string)
      bodies.push(body)
      if (body.generationConfig) return new Response(JSON.stringify({ error: { message: 'thinking_level is not supported' } }), { status: 400 })
      return new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })}\n\n`)
    }
    const full = await streamChat({ apiKey: 'k', model: 'm', thinking: 'high', fetch: fetchMock }, { system: 's', messages: [{ role: 'user', text: 'q' }] }, () => {})
    expect(full).toBe('ok')
    expect(bodies[0].generationConfig).toEqual({ thinkingConfig: { thinkingLevel: 'high' } })
    expect(bodies[1]).not.toHaveProperty('generationConfig')
  })

  it("exécute les appels d'outils et renvoie la signature de réflexion avec l'appel", async () => {
    const sse = (parts: unknown[]) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts } }] })}\n\n`)
    const bodies: { contents: { role: string; parts: Record<string, unknown>[] }[]; tools?: unknown }[] = []
    const replies = [
      sse([{ functionCall: { name: 'compter', args: { n: [1, 2] } }, thoughtSignature: 'sig' }]),
      sse([{ text: 'Réflexion', thought: true }, { text: 'Total : 3' }]),
    ]
    const fetchMock: typeof fetch = async (_url, init) => {
      bodies.push(JSON.parse(init!.body as string))
      return replies.shift()!
    }
    const calls: unknown[] = []
    const full = await streamChat(
      { apiKey: 'k', model: 'm', fetch: fetchMock },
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
    expect(full).toBe('Total : 3')
    expect(bodies[0]).not.toHaveProperty('generationConfig')
    expect(calls).toEqual([{ name: 'compter', args: { n: [1, 2] } }])
    expect(bodies[0].tools).toEqual([{ functionDeclarations: [{ name: 'compter', description: 'd', parameters: {} }] }])
    expect(bodies[1].contents.slice(1)).toEqual([
      { role: 'model', parts: [{ functionCall: { name: 'compter', args: { n: [1, 2] } }, thoughtSignature: 'sig' }] },
      { role: 'user', parts: [{ functionResponse: { name: 'compter', response: { resultat: { total: 3 } } } }] },
    ])
  })
})
