import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../settings'
import type { Transaction } from '../types'
import {
  buildClassifyPrompt,
  classificationCandidates,
  classifySystem,
  dropRareNewCategories,
  parseClassification,
} from './classify'
import { buildChatContext } from './context'
import { checkModel, generateJson, streamChat } from './gemini'
import { indexByRef, parseChart, parseRefs, txRef } from './refs'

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
  tx('salary', { isSalary: true, amount: 250000, kind: 'transfer' }),
  tx('internal', { flow: 'internal', kind: 'transfer' }),
]

describe('classification', () => {
  const candidates = classificationCandidates(all, '2026-09', DEFAULT_SETTINGS, new Set())

  it('ne retient que les opérations sans règle ni choix manuel', () => {
    expect(candidates.map((t) => t.id)).toEqual(['cafe', 'bar'])
    const manual = { ...DEFAULT_SETTINGS, assignments: { cafe: 'outings' } }
    expect(classificationCandidates(all, '2026-09', manual, new Set()).map((t) => t.id)).toEqual(['bar'])
    expect(classificationCandidates(all, '2026-09', DEFAULT_SETTINGS, new Set(['cafe'])).map((t) => t.id)).toEqual(['bar'])
  })

  it('une dépense exceptionnelle garde sa catégorie dans le contexte du copilote', () => {
    const context = buildChatContext(all, '2026-09', DEFAULT_SETTINGS, new Set(['bouygues']), '2026-09-30')
    expect(context).toContain('Bouygues Telecom | -10.00 | Abonnements et services (exceptionnel, hors budget)')
  })

  it("le prompt n'expose que des références courtes", () => {
    const prompt = buildClassifyPrompt(candidates, DEFAULT_SETTINGS)
    expect(prompt).toContain('"ref":"t0"')
    expect(prompt).toContain('"montant":-46.89')
    expect(prompt).toContain('outings = Restos et sorties')
    expect(prompt).not.toContain('Loyer')
    expect(prompt).not.toContain('"id"')
  })

  it('rend un avis par opération envoyée, et laisse en place ce qui est inexploitable', () => {
    const raw = [
      { ref: 't0', category: 'outings', reason: 'Café de quartier' },
      { ref: 't0', category: 'shopping', reason: 'doublon ignoré' },
      { ref: 't1', category: 'rent', reason: "une dépense prévue n'est pas une catégorie" },
      { ref: 't9', category: 'outings', reason: 'référence inconnue' },
      { ref: 'x', category: 'outings', reason: 'référence mal formée' },
    ]
    expect(parseClassification(raw, candidates, DEFAULT_SETTINGS, true)).toEqual([
      { transactionId: 'cafe', categoryId: 'outings', reason: 'Café de quartier' },
      { transactionId: 'bar', categoryId: 'misc', reason: "une dépense prévue n'est pas une catégorie" },
    ])
  })

  it('garde la justification quand Gemini ne tranche pas, et signale une absence de réponse', () => {
    const raw = [{ ref: 't0', category: 'none', reason: 'Libellé tronqué' }]
    expect(parseClassification(raw, candidates, DEFAULT_SETTINGS, true)).toEqual([
      { transactionId: 'cafe', categoryId: 'misc', reason: 'Libellé tronqué' },
      { transactionId: 'bar', categoryId: 'misc', reason: "Gemini n'a pas répondu pour cette opération." },
    ])
    expect(parseClassification({ oops: true }, candidates, DEFAULT_SETTINGS, true).map((s) => s.categoryId)).toEqual(['misc', 'misc'])
  })
})

describe('nouvelles catégories', () => {
  const candidates = classificationCandidates(all, '2026-09', DEFAULT_SETTINGS, new Set())
  const raw = [
    { ref: 't0', category: 'new', newCategory: 'restos et sorties', reason: 'nom déjà pris' },
    { ref: 't1', category: 'new', newCategory: 'Concerts', reason: 'Bar à concerts' },
  ]

  it('sont proposées si elles sont autorisées ; un nom existant renvoie à la catégorie', () => {
    expect(parseClassification(raw, candidates, DEFAULT_SETTINGS, true)).toEqual([
      { transactionId: 'cafe', categoryId: 'outings', reason: 'nom déjà pris' },
      { transactionId: 'bar', categoryId: null, newCategory: 'Concerts', reason: 'Bar à concerts' },
    ])
  })

  it("laissent l'opération en place quand l'option est désactivée", () => {
    expect(parseClassification(raw, candidates, DEFAULT_SETTINGS, false).map((s) => s.categoryId)).toEqual(['misc', 'misc'])
    expect(classifySystem(false)).toContain('Ne propose jamais de nouvelle catégorie.')
    expect(classifySystem(true)).toContain('au moins deux opérations')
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
    const context = buildChatContext(all, '2026-09', DEFAULT_SETTINGS, new Set(), '2026-09-30')
    expect(context).toContain("Mois affiché dans l'application : Septembre 2026.")
    expect(context).toContain('2026-09-10 jeu | BoursoBank | Café Dupont | -46.89 | Divers (imprévu)\n')
    expect(context).toContain('Bouygues Telecom | -10.00 | Abonnements et services (dépense prévue : Box et mobile)')
    expect(context).toContain('- Divers : 56.89')
    expect(context).toContain('| flux interne')
    expect(context).toContain('- Salaire : 2500.00 / 0.00')
  })

  it('donne les indices du commerce et les mois précédents, mais pas au-delà de douze mois', () => {
    const history = [
      ...all,
      tx('older', { date: '2026-08-15', budgetMonth: '2026-08', label: 'Le Perchoir', mcc: '5813', bankCategory: 'Bars' }),
      tx('ancient', { date: '2025-09-15', budgetMonth: '2025-09', label: 'Trop vieux' }),
    ]
    // Le mois affiché est septembre, mais on est en octobre : l'historique part du mois en cours.
    const context = buildChatContext(history, '2026-09', DEFAULT_SETTINGS, new Set(), '2026-10-02')
    expect(context).toContain('### Septembre 2026 (mois analysé)')
    expect(context).toContain('2026-08-15 sam | BoursoBank | Le Perchoir | -10.00 | Restos et sorties (imprévu) | mcc 5813 · Bars')
    expect(context.indexOf('### Septembre 2026')).toBeLessThan(context.indexOf('### Août 2026'))
    expect(context).not.toContain('Trop vieux')
  })
})

describe('blocs du copilote', () => {
  it('donne à chaque opération une référence courte, stable et présente dans le contexte', () => {
    expect(txRef('cafe')).toMatch(/^[0-9a-z]{7}$/)
    expect(txRef('cafe')).toBe(txRef('cafe'))
    expect(new Set(all.map((t) => txRef(t.id))).size).toBe(all.length)
    expect(indexByRef(all).get(txRef('bar'))?.id).toBe('bar')
    const context = buildChatContext(all, '2026-09', DEFAULT_SETTINGS, new Set(), '2026-09-30')
    expect(context).toContain(`${txRef('cafe')} | 2026-09-10 jeu | BoursoBank | Café Dupont`)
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
})
