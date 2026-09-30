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

  it("le prompt n'expose que des références courtes", () => {
    const prompt = buildClassifyPrompt(candidates, DEFAULT_SETTINGS)
    expect(prompt).toContain('"ref":"t0"')
    expect(prompt).toContain('"montant":-46.89')
    expect(prompt).toContain('outings = Restos et sorties')
    expect(prompt).not.toContain('Loyer')
    expect(prompt).not.toContain('"id"')
  })

  it('filtre les réponses invalides', () => {
    const raw = [
      { ref: 't0', category: 'outings', reason: 'Restaurant' },
      { ref: 't0', category: 'shopping', reason: 'doublon' },
      { ref: 't1', category: 'rent', reason: 'un poste planifié n\'est pas une catégorie' },
      { ref: 't9', category: 'outings', reason: 'référence inconnue' },
      { ref: 'x', category: 'outings', reason: 'référence mal formée' },
    ]
    expect(parseClassification(raw, candidates, DEFAULT_SETTINGS, true)).toEqual([
      { transactionId: 'cafe', categoryId: 'outings', reason: 'Restaurant' },
    ])
    expect(parseClassification({ oops: true }, candidates, DEFAULT_SETTINGS, true)).toEqual([])
  })

  it('accepte une nouvelle catégorie, ignore « none » et la catégorie déjà en place', () => {
    const raw = [
      { ref: 't0', category: 'none', reason: 'inconnu' },
      { ref: 't1', category: 'new', newCategory: 'Concerts', reason: 'Bar' },
    ]
    expect(parseClassification(raw, candidates, DEFAULT_SETTINGS, true)).toEqual([
      { transactionId: 'bar', categoryId: null, newCategory: 'Concerts', reason: 'Bar' },
    ])
    const same = [
      { ref: 't1', category: 'misc', reason: 'déjà là' },
      { ref: 't0', category: 'new', newCategory: 'divers', reason: 'déjà là' },
    ]
    expect(parseClassification(same, candidates, DEFAULT_SETTINGS, true)).toEqual([])
    const named = [{ ref: 't0', category: 'new', newCategory: 'restos et sorties', reason: 'nom existant' }]
    expect(parseClassification(named, candidates, DEFAULT_SETTINGS, true)).toEqual([
      { transactionId: 'cafe', categoryId: 'outings', reason: 'nom existant' },
    ])
  })
})

describe('nouvelles catégories', () => {
  const candidates = classificationCandidates(all, '2026-09', DEFAULT_SETTINGS, new Set())
  const raw = [{ ref: 't1', category: 'new', newCategory: 'Concerts', reason: 'Bar' }]

  it('sont refusées quand l\'option est désactivée', () => {
    expect(parseClassification(raw, candidates, DEFAULT_SETTINGS, false)).toEqual([])
    expect(classifySystem(false)).toContain('Ne propose jamais de nouvelle catégorie.')
    expect(classifySystem(true)).toContain('au moins deux opérations')
  })

  it('sont écartées si elles ne regroupent qu\'une opération', () => {
    const one = { transactionId: 'a', categoryId: null, newCategory: 'Concerts', reason: '' }
    const existing = { transactionId: 'c', categoryId: 'daily', reason: '' }
    expect(dropRareNewCategories([one, existing])).toEqual([existing])
    const two = [one, { ...one, transactionId: 'b', newCategory: 'concerts' }, existing]
    expect(dropRareNewCategories(two)).toEqual(two)
  })
})

describe('contexte du copilote', () => {
  it("résume l'état du mois et liste les opérations avec leur catégorie", () => {
    const context = buildChatContext(all, '2026-09', DEFAULT_SETTINGS, new Set(), '2026-09-30')
    expect(context).toContain('Mois analysé : Septembre 2026.')
    expect(context).toContain('2026-09-10 | BoursoBank | Café Dupont | -46.89 | Divers (imprévu)')
    expect(context).toContain('Bouygues Telecom | -10.00 | Abonnements et services (poste planifié : Box et mobile)')
    expect(context).toContain('- Divers : 56.89')
    expect(context).toContain('| flux interne')
    expect(context).toContain('- Salaire : 2500.00 / 0.00')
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
