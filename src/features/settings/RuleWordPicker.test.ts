import { describe, expect, it } from 'vitest'
import { findTokenRange, nextTokenRange } from './ruleWordRange'

describe('RuleWordPicker', () => {
  const tokens = ['CARREFOUR', 'MARKET', 'PARIS', '11']

  it('repère la plage contiguë correspondant au champ texte (insensible à la casse)', () => {
    expect(findTokenRange(tokens, '')).toBeNull()
    expect(findTokenRange(tokens, '   ')).toBeNull()
    expect(findTokenRange(tokens, 'carrefour')).toEqual([0, 0])
    expect(findTokenRange(tokens, 'CARREFOUR MARKET')).toEqual([0, 1])
    expect(findTokenRange(tokens, '  market   paris ')).toEqual([1, 2])
    expect(findTokenRange(tokens, 'CARREFOUR MARKET PARIS 11')).toEqual([0, 3])
    // Sous-chaîne partielle ou non contiguë : aucune plage sélectionnée.
    expect(findTokenRange(tokens, 'CARREF')).toBeNull()
    expect(findTokenRange(tokens, 'CARREFOUR PARIS')).toBeNull()
  })

  it('gère le clic sur un mot : démarrage, extension contiguë, retrait de borne et recentrage', () => {
    // Démarrage depuis vide.
    expect(nextTokenRange(null, 1)).toEqual([1, 1])
    // Clic sur l'unique mot sélectionné : désélection.
    expect(nextTokenRange([1, 1], 1)).toBeNull()
    // Extension contiguë vers la droite et vers la gauche.
    expect(nextTokenRange([1, 1], 3)).toEqual([1, 3])
    expect(nextTokenRange([2, 3], 0)).toEqual([0, 3])
    // Retrait d'une borne.
    expect(nextTokenRange([0, 3], 0)).toEqual([1, 3])
    expect(nextTokenRange([0, 3], 3)).toEqual([0, 2])
    // Clic à l'intérieur de la plage : recentre sur ce mot.
    expect(nextTokenRange([0, 3], 1)).toEqual([1, 1])
  })
})
