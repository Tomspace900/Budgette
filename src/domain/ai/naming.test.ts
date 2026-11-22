import { describe, expect, it } from 'vitest'
import { TEST_SETTINGS } from '../testSettings'
import type { Transaction } from '../types'
import { buildNamingPrompt, NAMING_SYSTEM, namingCandidates, parseNaming } from './naming'

const tx = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: '2026-09-10',
  date: '2026-09-10',
  budgetMonth: '2026-09',
  amount: -1199,
  kind: 'card',
  flow: 'external',
  label: id,
  rawLabel: id,
  isSalary: false,
  ...over,
})

const indie = tx('indie', { label: 'PAYPAL *INDIEGAME', rawLabel: 'CARTE 09/09/26 PAYPAL *INDIEGAME', mcc: '5816' })
const steam = tx('steam', { label: 'PAYPAL *STEAMGAMES', rawLabel: 'CARTE 09/09/26 PAYPAL *STEAMGAMES', mcc: '5816' })
const amazon = tx('amazon', { label: 'AMZN Mktp FR', rawLabel: 'CARTE 09/09/26 AMZN Mktp FR' })
const bistrot = tx('bistrot', { label: 'LE BISTROT', amount: -1800 })

const classified = {
  ...TEST_SETTINGS,
  assignments: { indie: 'leisure', steam: 'leisure', amazon: 'shopping', bistrot: 'outings', nomme: 'outings', decrite: 'outings', aout: 'outings' },
}

describe('nommage du mois', () => {
  it('ne reprend que les opérations déjà classées, inconnues du catalogue, sans libellé choisi ni description, hors virements internes, pas encore regardées', () => {
    const list = [
      indie,
      steam,
      amazon,
      bistrot,
      tx('a-classer'),
      tx('nomme', { customLabel: 'Déjà nommée' }),
      tx('decrite', { description: 'déjà décrite' }),
      tx('interne', { flow: 'internal' }),
      tx('aout', { budgetMonth: '2026-08' }),
    ]
    expect(namingCandidates(list, classified).map((t) => t.id)).toEqual(['indie', 'bistrot', 'aout'])
    expect(namingCandidates(list, classified, new Set(['bistrot'])).map((t) => t.id)).toEqual(['indie', 'aout'])
  })

  it('donne à Gemini les indices de chaque opération, dont sa catégorie et sa place dans le budget', () => {
    const edf = tx('edf', { label: 'EDF', rawLabel: 'PRLV EDF CLIENTS' })
    const settings = { ...classified, smoothing: { bistrot: 6 } }
    const prompt = buildNamingPrompt([indie, bistrot, edf], settings, new Set(['indie']))
    expect(prompt).toContain('{"ref":"o0","libelle":"PAYPAL *INDIEGAME","brut":"CARTE 09/09/26 PAYPAL *INDIEGAME","type":"Carte","montant":-11.99,"date":"2026-09-10","categorie":"Loisirs et culture","budget":"exceptionnelle, hors budget","mcc":"5816"}')
    expect(prompt).toContain('"ref":"o1","libelle":"LE BISTROT","brut":"bistrot","type":"Carte","montant":-18,"date":"2026-09-10","categorie":"Restos et sorties","budget":"enveloppe Plaisir, lissée sur 6 mois"')
    expect(prompt).toContain('"ref":"o2","libelle":"EDF","brut":"PRLV EDF CLIENTS","type":"Carte","montant":-11.99,"date":"2026-09-10","categorie":"Logement","budget":"dépense prévue Énergie"')
    expect(prompt).not.toContain('"id"')
    expect(NAMING_SYSTEM).toContain('« CB LECLERC 12/09 » → « Leclerc »')
    // Le nom reste celui du relevé, nettoyé ; la description, courte et facultative, dit ce que c'est.
    expect(NAMING_SYSTEM).toContain('« PAYPAL *SPOTIFY » → « PayPal Spotify »')
    expect(NAMING_SYSTEM).toContain("n'ajoute pas de type devant")
  })

  it('garde ce que Gemini apporte, sans libellé identique au relevé ni au nom canonique', () => {
    const raw = [
      { ref: 'o0', nom: 'IndieGame', description: 'boutique de jeux vidéo en ligne' },
      { ref: 'o0', nom: 'doublon', description: 'ignoré' },
      { ref: 'o1', nom: 'LE BISTROT', description: '' },
      { ref: 'o2', nom: 'Amazon', description: 'commande en ligne' },
      { ref: 'o9', nom: 'inconnu', description: 'référence inconnue' },
    ]
    // LE BISTROT a reçu une réponse sans rien à changer : il compte comme regardé.
    // Amazon a déjà ce nom canonique dans le catalogue : seul la description est retenue.
    expect(parseNaming(raw, [indie, bistrot, amazon])).toEqual({
      suggestions: [
        { transactionId: 'indie', label: 'IndieGame', description: 'boutique de jeux vidéo en ligne' },
        { transactionId: 'amazon', description: 'commande en ligne' },
      ],
      answered: ['indie', 'bistrot', 'amazon'],
    })
    expect(parseNaming({ oops: true }, [indie])).toEqual({ suggestions: [], answered: [] })
  })
})
