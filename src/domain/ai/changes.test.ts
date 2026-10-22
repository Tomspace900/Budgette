import { describe, expect, it } from 'vitest'
import { TEST_SETTINGS } from '../testSettings'
import { type Catalog, catalogOf, changesBlock, type ChangeRow, NEW_LINE, parseChanges, summarizeChanges, validateChanges } from './changes'
import { txRef } from './refs'

const rows: ChangeRow[] = [
  { id: 'ordi', date: '2026-09-12', label: 'FNAC', amount: -149900, categoryId: 'shopping' },
  { id: 'salaire', date: '2026-09-01', label: 'ACME', amount: 250000, categoryId: 'salary' },
  { id: 'spotify', date: '2026-09-03', label: 'SPOTIFY', amount: -1199, categoryId: 'misc' },
]
const catalog: Catalog = catalogOf(TEST_SETTINGS, '2026-09')
const validate = (args: Record<string, unknown>) => validateChanges({ titre: 'Essai', ...args }, rows, catalog, '2026-09')

describe('modifications proposées par le copilote', () => {
  it('garde les changements valides, désignés par leur numéro', () => {
    const { changes, errors } = validate({
      operations: [
        { numero: 1, lissage: 36, libelle: '  MacBook  Air ', description: 'ordinateur portable' },
        { numero: 3, categorie: 'subscriptions', ligne: 'telecom' },
      ],
    })
    expect(errors).toEqual([])
    expect(changes).toEqual({
      title: 'Essai',
      month: '2026-09',
      operations: [
        { ref: txRef('ordi'), smoothing: 36, label: 'MacBook Air', description: 'ordinateur portable' },
        { ref: txRef('spotify'), categoryId: 'subscriptions', plannedId: 'telecom' },
      ],
      rules: [],
      lines: [],
    })
  })

  it('retire un lissage, rend une opération au budget, efface libellé et description', () => {
    const { changes } = validate({ operations: [{ numero: 1, lissage: 0, exceptionnelle: false, libelle: '', description: '' }] })
    expect(changes.operations).toEqual([{ ref: txRef('ordi'), smoothing: null, exceptional: false, label: null, description: null }])
  })

  it('renvoie au modèle ce qui ne va pas, et écarte le reste', () => {
    const { changes, errors } = validate({
      operations: [
        { numero: 9, categorie: 'outings' },
        { numero: 2, lissage: 12 },
        { numero: 1, lissage: 120 },
        { numero: 3, categorie: 'inconnue' },
        { numero: 3, ligne: 'rent' },
        { numero: 1, lissage: 12, exceptionnelle: true },
      ],
    })
    expect(errors).toEqual([
      'Opération #9 inconnue.',
      'Opération #2 : seule une dépense se lisse.',
      'Opération #1 : lissage de 2 à 60 mois.',
      'Opération #3 : catégorie « inconnue » inconnue.',
      'Opération #3 proposée deux fois : une seule fois avec tous ses changements.',
      'Opération #1 proposée deux fois : une seule fois avec tous ses changements.',
    ])
    expect(changes.operations).toEqual([])
    expect(validate({ operations: [{ numero: 2, ligne: 'rent' }] }).errors).toEqual([
      "Opération #2 : la ligne « rent » n'est pas de la nature de sa catégorie.",
    ])
    expect(validate({ operations: [{ numero: 1, lissage: 12, exceptionnelle: true }] }).errors).toEqual([
      'Opération #1 : lissée ou exceptionnelle, pas les deux.',
    ])
  })

  it('crée une ligne prévue et une règle qui la vise par son nom', () => {
    const { changes, errors } = validate({
      nouvelles_lignes: [{ nom: 'Spotify', montant: 11.99 }, { nom: 'Loyer', montant: 800 }],
      regles: [
        { libelle: 'SPOTIFY', mode: 'exact', categorie: 'subscriptions', ligne: 'Spotify' },
        { libelle: 'SF', mode: 'contient', categorie: 'subscriptions' },
      ],
      operations: [{ numero: 3, categorie: 'subscriptions', ligne: 'spotify' }],
    })
    expect(errors).toEqual([
      'La ligne « Loyer » existe déjà : utilise son identifiant.',
      'Règle « SF » : texte trop court pour désigner des opérations.',
    ])
    expect(changes.lines).toEqual([{ name: 'Spotify', amount: 1199, yearly: false }])
    expect(changes.rules).toEqual([{ merchant: 'SPOTIFY', categoryId: 'subscriptions', plannedId: `${NEW_LINE}Spotify` }])
    expect(changes.operations).toEqual([{ ref: txRef('spotify'), categoryId: 'subscriptions', plannedId: `${NEW_LINE}Spotify` }])
  })

  it('dit au modèle ce qui est prêt, sans prétendre que c’est fait', () => {
    const { changes, errors } = validate({ operations: [{ numero: 1, lissage: 36 }, { numero: 9 }] })
    expect(summarizeChanges(changes, errors)).toMatchObject({ pret: 1, erreurs: ['Opération #9 inconnue.'] })
    expect(summarizeChanges(changes, errors).consigne).toContain('sans dire que c\'est fait')
  })

  it('passe par un bloc que l’application relit à l’identique', () => {
    const { changes } = validate({ titre: 'Ordinateur lissé', operations: [{ numero: 1, lissage: 36 }] })
    const block = changesBlock(changes)
    const [, info, body] = /```modifications ([^\n]*)\n([\s\S]*?)\n```/.exec(block)!
    expect(parseChanges(body, info)).toEqual(changes)
    expect(parseChanges('pas du json', 'x')).toBeNull()
  })
})
