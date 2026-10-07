import { describe, expect, it } from 'vitest'
import type { Settings } from '../settings'
import { TEST_SETTINGS } from '../testSettings'
import type { Transaction } from '../types'
import { buildReviewPrompt, parseReview, reviewCandidates } from './review'

const tx = (id: string, month: string, label: string, amount: number, over: Partial<Transaction> = {}): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: `${month}-10`,
  date: `${month}-10`,
  budgetMonth: month,
  amount,
  kind: 'card',
  flow: 'external',
  label,
  rawLabel: label,
  isSalary: false,
  ...over,
})

const MONTH = '2026-09'
const shopping = (settings: Settings = TEST_SETTINGS): Settings => ({
  ...settings,
  rules: [
    { id: 'fnac', contains: 'FNAC', categoryId: 'shopping' },
    { id: 'resto', contains: 'RESTO', categoryId: 'outings' },
    ...settings.rules,
  ],
})
const keys = (list: { key: string }[]) => list.map((c) => c.key)

describe('points de la revue du mois', () => {
  it('repère une grosse dépense face à la dépense habituelle de sa catégorie', () => {
    const history = ['2026-06', '2026-07', '2026-08'].map((m, i) => tx(`old${i}`, m, 'FNAC LIVRES', -2000))
    const list = [...history, tx('mac', MONTH, 'FNAC ORDINATEUR', -15000), tx('livre', MONTH, 'FNAC BD', -5000)]
    expect(reviewCandidates(list, MONTH, shopping(), new Set())).toEqual([
      { kind: 'large', key: 'large:mac', transactionId: 'mac', categoryId: 'shopping', envelope: 0, median: 2000 },
    ])
  })

  it('repère une grosse dépense face à son enveloppe, ou seule au-delà de 300 €', () => {
    const withEnvelope: Settings = {
      ...shopping(),
      targetHistory: [{ from: '2026-01', targets: { ...TEST_SETTINGS.targetHistory[0].targets, envelopes: { pleasure: 20000 } } }],
    }
    expect(keys(reviewCandidates([tx('a', MONTH, 'FNAC', -12000)], MONTH, withEnvelope, new Set()))).toEqual(['large:a'])
    const alone = { ...shopping(), targetHistory: [{ from: '2026-01', targets: { ...TEST_SETTINGS.targetHistory[0].targets, envelopes: {} } }] }
    const list = [tx('gros', MONTH, 'FNAC', -35000), tx('moyen', MONTH, 'FNAC TV', -20000)]
    expect(keys(reviewCandidates(list, MONTH, alone, new Set()))).toEqual(['large:gros'])
  })

  it('ignore ce qui est déjà exceptionnel, lissé, rattaché à une ligne prévue, ou écarté', () => {
    const settings = { ...shopping(), smoothing: { lisse: 12 }, reviewDismissed: ['large:ecarte'] }
    const list = [
      tx('exc', MONTH, 'FNAC', -50000),
      tx('lisse', MONTH, 'FNAC', -50000),
      tx('edf', MONTH, 'EDF', -50000),
      tx('ecarte', MONTH, 'FNAC', -50000),
      tx('reste', MONTH, 'FNAC', -50000),
    ]
    expect(keys(reviewCandidates(list, MONTH, settings, new Set(['exc'])))).toEqual(['large:reste'])
  })

  it('repère une dépense qui revient chaque mois au même montant, sans ligne prévue', () => {
    const list = [
      tx('s1', '2026-07', 'SPOTIFY', -1199),
      tx('s2', '2026-08', 'Spotify', -1199),
      tx('s3', MONTH, 'SPOTIFY', -1199),
      ...['2026-07', '2026-08', MONTH].map((m, i) => tx(`u${i}`, m, 'U EXPRESS', [-400, -2500, -1200][i])),
      tx('n1', '2026-07', 'NETFLIX', -1349),
      tx('n2', '2026-08', 'NETFLIX', -1349),
    ]
    expect(reviewCandidates(list, MONTH, TEST_SETTINGS, new Set())).toEqual([
      {
        kind: 'recurring',
        key: 'recurring:spotify',
        label: 'SPOTIFY',
        categoryId: 'misc',
        transactionIds: ['s1', 's2', 's3'],
        months: 3,
        amount: 1199,
      },
    ])
  })

  it('repère une catégorie très au-dessus de sa moyenne', () => {
    const list = [
      ...['2026-06', '2026-07', '2026-08'].map((m, i) => tx(`r${i}`, m, 'RESTO', -10000)),
      tx('r9', MONTH, 'RESTO DU PORT', -14000),
      tx('r10', MONTH, 'RESTO CHEZ PAUL', -11000),
    ]
    expect(reviewCandidates(list, MONTH, shopping(), new Set())).toEqual([
      { kind: 'drift', key: `drift:${MONTH}:outings`, categoryId: 'outings', transactionIds: ['r9', 'r10'], actual: 25000, average: 10000 },
    ])
  })
})

describe('propositions de la revue du mois', () => {
  const list = [tx('mac', MONTH, 'FNAC ORDINATEUR', -150000, { rawLabel: 'CB FNAC 12/09' }), tx('s', MONTH, 'SPOTIFY', -1199)]
  const candidates = [
    { kind: 'large' as const, key: 'large:mac', transactionId: 'mac', categoryId: 'shopping', envelope: 20000, median: 2000 },
    { kind: 'recurring' as const, key: 'recurring:spotify', label: 'SPOTIFY', categoryId: 'misc', transactionIds: ['s'], months: 3, amount: 1199 },
    { kind: 'drift' as const, key: 'drift:outings', categoryId: 'outings', transactionIds: [], actual: 25000, average: 10000 },
  ]

  it('décrit chaque point à Gemini par une référence courte', () => {
    const prompt = buildReviewPrompt(candidates, list, TEST_SETTINGS, '<donnees>…</donnees>')
    expect(prompt).toContain('<donnees>…</donnees>\n\nPoints à revoir :')
    expect(prompt).toContain('{"ref":"p0","type":"grosse dépense","libelle":"FNAC ORDINATEUR","brut":"CB FNAC 12/09","date":"2026-09-10","montant":-1500,"categorie":"Shopping","enveloppe_mensuelle":200,"depense_habituelle":20}')
    expect(prompt).toContain('{"ref":"p1","type":"dépense récurrente","libelle":"SPOTIFY","categorie":"Divers","mois":3,"montant_habituel":11.99}')
    expect(prompt).toContain('{"ref":"p2","type":"catégorie en hausse","categorie":"Restos et sorties","ce_mois":250,"moyenne":100}')
    expect(prompt).not.toContain('large:')
  })

  it('ne garde que les décisions que chaque point admet', () => {
    const raw = [
      { ref: 'p0', decision: 'lisser', mois: 36, raison: 'Ordinateur' },
      { ref: 'p0', decision: 'exceptionnelle', raison: 'doublon ignoré' },
      { ref: 'p1', decision: 'ligne', nom: 'Spotify', raison: 'Abonnement' },
      { ref: 'p2', decision: 'lisser', mois: 12, raison: 'Trois restaurants en vacances' },
      { ref: 'p9', decision: 'rien', raison: 'référence inconnue' },
    ]
    expect(parseReview(raw, candidates)).toEqual([
      { key: 'large:mac', decision: 'smooth', months: 36, reason: 'Ordinateur' },
      { key: 'recurring:spotify', decision: 'line', name: 'Spotify', reason: 'Abonnement' },
      { key: 'drift:outings', decision: 'none', reason: 'Trois restaurants en vacances' },
    ])
  })

  it('refuse un lissage hors de 2 à 60 mois et une ligne sans nom', () => {
    const raw = [
      { ref: 'p0', decision: 'lisser', mois: 120, raison: 'trop long' },
      { ref: 'p1', decision: 'ligne', nom: ' ', raison: 'sans nom' },
    ]
    expect(parseReview(raw, candidates).map((p) => p.decision)).toEqual(['none', 'none'])
    expect(parseReview({ oops: true }, candidates)).toEqual([])
  })
})
