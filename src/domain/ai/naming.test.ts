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

const steam = tx('steam', { label: 'PAYPAL *STEAMGAMES', rawLabel: 'CARTE 09/09/26 PAYPAL *STEAMGAMES', mcc: '5816' })
const bistrot = tx('bistrot', { label: 'LE BISTROT', amount: -1800 })

const classified = { ...TEST_SETTINGS, assignments: { steam: 'leisure', bistrot: 'outings', nomme: 'outings', decrite: 'outings', aout: 'outings' } }

describe('nommage du mois', () => {
  it('ne reprend que les opérations déjà classées, sans libellé choisi ni description, hors virements internes, pas encore regardées', () => {
    const list = [
      steam,
      bistrot,
      tx('a-classer'),
      tx('nomme', { customLabel: 'Déjà nommée' }),
      tx('decrite', { description: 'déjà décrite' }),
      tx('interne', { flow: 'internal' }),
      tx('aout', { budgetMonth: '2026-08' }),
    ]
    expect(namingCandidates(list, classified).map((t) => t.id)).toEqual(['steam', 'bistrot', 'aout'])
    expect(namingCandidates(list, classified, new Set(['bistrot'])).map((t) => t.id)).toEqual(['steam', 'aout'])
  })

  it('donne à Gemini les indices de chaque opération, dont sa catégorie et sa place dans le budget', () => {
    const edf = tx('edf', { label: 'EDF', rawLabel: 'PRLV EDF CLIENTS' })
    const settings = { ...classified, smoothing: { bistrot: 6 } }
    const prompt = buildNamingPrompt([steam, bistrot, edf], settings, new Set(['steam']))
    expect(prompt).toContain('{"ref":"o0","libelle":"PAYPAL *STEAMGAMES","brut":"CARTE 09/09/26 PAYPAL *STEAMGAMES","type":"Carte","montant":-11.99,"date":"2026-09-10","categorie":"Loisirs et culture","budget":"exceptionnelle, hors budget","mcc":"5816"}')
    expect(prompt).toContain('"ref":"o1","libelle":"LE BISTROT","brut":"bistrot","type":"Carte","montant":-18,"date":"2026-09-10","categorie":"Restos et sorties","budget":"enveloppe Plaisir, lissée sur 6 mois"')
    expect(prompt).toContain('"ref":"o2","libelle":"EDF","brut":"PRLV EDF CLIENTS","type":"Carte","montant":-11.99,"date":"2026-09-10","categorie":"Logement","budget":"dépense prévue Énergie"')
    expect(prompt).not.toContain('"id"')
    expect(NAMING_SYSTEM).toContain('« PAYPAL *STEAMGAMES » → « PayPal Steamgames »')
    // Le nom reste celui du relevé, nettoyé ; la description, courte et facultative, dit ce que c'est.
    expect(NAMING_SYSTEM).toContain('« CB CARREFOURMARKET 12/09 » → « Carrefour Market »')
    expect(NAMING_SYSTEM).toContain("N'ajoute pas de type devant")
  })

  it('garde ce que Gemini apporte, sans libellé identique au relevé', () => {
    const raw = [
      { ref: 'o0', nom: 'Steam', description: 'boutique de jeux vidéo en ligne' },
      { ref: 'o0', nom: 'doublon', description: 'ignoré' },
      { ref: 'o1', nom: 'LE BISTROT', description: '' },
      { ref: 'o9', nom: 'inconnu', description: 'référence inconnue' },
    ]
    // LE BISTROT a reçu une réponse sans rien à changer : il compte comme regardé.
    expect(parseNaming(raw, [steam, bistrot])).toEqual({
      suggestions: [{ transactionId: 'steam', label: 'Steam', description: 'boutique de jeux vidéo en ligne' }],
      answered: ['steam', 'bistrot'],
    })
    expect(parseNaming({ oops: true }, [steam])).toEqual({ suggestions: [], answered: [] })
  })
})
