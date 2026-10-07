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
  it('ne reprend que les opérations déjà classées du mois, sans libellé choisi ni description, hors virements internes', () => {
    const list = [
      steam,
      bistrot,
      tx('a-classer'),
      tx('nomme', { customLabel: 'Déjà nommée' }),
      tx('decrite', { description: 'déjà décrite' }),
      tx('interne', { flow: 'internal' }),
      tx('aout', { budgetMonth: '2026-08' }),
    ]
    expect(namingCandidates(list, '2026-09', classified).map((t) => t.id)).toEqual(['steam', 'bistrot'])
    expect(namingCandidates(list, undefined, classified).map((t) => t.id)).toEqual(['steam', 'bistrot', 'aout'])
  })

  it('donne à Gemini les indices de chaque opération, dont sa catégorie et sa place dans le budget', () => {
    const edf = tx('edf', { label: 'EDF', rawLabel: 'PRLV EDF CLIENTS' })
    const settings = { ...classified, smoothing: { bistrot: 6 } }
    const prompt = buildNamingPrompt([steam, bistrot, edf], settings, new Set(['steam']))
    expect(prompt).toContain('{"ref":"o0","libelle":"PAYPAL *STEAMGAMES","brut":"CARTE 09/09/26 PAYPAL *STEAMGAMES","type":"Carte","montant":-11.99,"date":"2026-09-10","categorie":"Loisirs et culture","budget":"exceptionnelle, hors budget","mcc":"5816"}')
    expect(prompt).toContain('"ref":"o1","libelle":"LE BISTROT","brut":"bistrot","type":"Carte","montant":-18,"date":"2026-09-10","categorie":"Restos et sorties","budget":"enveloppe Plaisir, lissée sur 6 mois"')
    expect(prompt).toContain('"ref":"o2","libelle":"EDF","brut":"PRLV EDF CLIENTS","type":"Carte","montant":-11.99,"date":"2026-09-10","categorie":"Logement","budget":"dépense prévue Énergie"')
    expect(prompt).not.toContain('"id"')
    expect(NAMING_SYSTEM).toContain('« PAYPAL *STEAMGAMES » → « Steam »')
    // Une obligation est nommée par son objet, l'organisme reste dans la description.
    expect(NAMING_SYSTEM).toContain('« Remboursement prêt étudiant »')
    expect(NAMING_SYSTEM).toContain("l'organisme payé, pour ne pas le perdre")
  })

  it('garde ce que Gemini apporte, sans libellé identique au relevé', () => {
    const raw = [
      { ref: 'o0', nom: 'Steam', description: 'boutique de jeux vidéo en ligne' },
      { ref: 'o0', nom: 'doublon', description: 'ignoré' },
      { ref: 'o1', nom: 'LE BISTROT', description: '' },
      { ref: 'o9', nom: 'inconnu', description: 'référence inconnue' },
    ]
    expect(parseNaming(raw, [steam, bistrot])).toEqual([
      { transactionId: 'steam', label: 'Steam', description: 'boutique de jeux vidéo en ligne' },
    ])
    expect(parseNaming({ oops: true }, [steam])).toEqual([])
  })
})
