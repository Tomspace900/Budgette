import { describe, expect, it } from 'vitest'
import {
  BANK_ADAPTERS,
  bankDisplayName,
  bankDotClass,
  bankSlugOf,
  bankTextClass,
  getBankAdapter,
  hasConnector,
  isInternalBankType,
  supportsCsv,
} from './index'

describe('registre des banques', () => {
  it('expose les trois adaptateurs dédiés par identifiant', () => {
    expect(BANK_ADAPTERS.map((a) => a.id)).toEqual(['boursobank', 'traderepublic', 'caisseepargne'])
    expect(getBankAdapter('boursobank')?.displayName).toBe('BoursoBank')
    expect(getBankAdapter('traderepublic')?.displayName).toBe('Trade Republic')
    expect(getBankAdapter('caisseepargne')?.displayName).toBe("Caisse d'Épargne")
    expect(getBankAdapter('revolut')).toBeUndefined()
  })

  it('calcule un slug stable pour les banques connues et hors registre', () => {
    expect(bankSlugOf('Boursorama')).toBe('boursobank')
    expect(bankSlugOf('BoursoBank')).toBe('boursobank')
    expect(bankSlugOf("Caisse d'Epargne Ile-de-France")).toBe('caisseepargne')
    expect(bankSlugOf('Caisse d’Épargne Bretagne')).toBe('caisseepargne')
    expect(bankSlugOf('Trade Republic')).toBe('traderepublic')
    expect(bankSlugOf('Crédit Agricole')).toBe('credit-agricole')
    expect(bankSlugOf('Société Générale')).toBe('societe-generale')
    expect(bankSlugOf('  N26 Bank  ')).toBe('n26-bank')
    expect(bankSlugOf('---')).toBe('bank')
  })

  it('résout le nom affiché depuis le registre, sinon le repli, sinon le slug', () => {
    expect(bankDisplayName('boursobank', 'Boursorama')).toBe('BoursoBank')
    expect(bankDisplayName('caisseepargne')).toBe("Caisse d'Épargne")
    expect(bankDisplayName('credit-agricole', 'Crédit Agricole')).toBe('Crédit Agricole')
    expect(bankDisplayName('credit-agricole', '   ')).toBe('credit-agricole')
    expect(bankDisplayName('revolut')).toBe('revolut')
  })

  it('donne les classes dédiées aux banques enregistrées et une teinte déterministe sinon', () => {
    expect(bankDotClass('boursobank')).toBe('bg-bourso')
    expect(bankTextClass('boursobank')).toBe('text-bourso')
    expect(bankDotClass('traderepublic')).toBe('bg-foreground')
    expect(bankTextClass('traderepublic')).toBe('text-foreground')
    expect(bankDotClass('caisseepargne')).toBe('bg-caisse-epargne')
    expect(bankTextClass('caisseepargne')).toBe('text-caisse-epargne')

    const dotA = bankDotClass('credit-agricole')
    const textA = bankTextClass('credit-agricole')
    expect(dotA).toMatch(/^bg-\(--cat-[a-z]+\)$/)
    expect(textA).toMatch(/^text-\(color:--cat-[a-z]+\)$/)
    // Même teinte entre la pastille et l'icône, et stable d'un appel à l'autre.
    expect(dotA.replace('bg-(--cat-', '').replace(')', '')).toBe(textA.replace('text-(color:--cat-', '').replace(')', ''))
    expect(bankDotClass('credit-agricole')).toBe(dotA)
    expect(bankTextClass('credit-agricole')).toBe(textA)
  })

  it('indique quelles banques disposent d’un parseur CSV', () => {
    expect(supportsCsv('boursobank')).toBe(true)
    expect(supportsCsv('traderepublic')).toBe(true)
    expect(supportsCsv('caisseepargne')).toBe(true)
    expect(supportsCsv('credit-agricole')).toBe(false)
    expect(supportsCsv('revolut')).toBe(false)
  })

  it('applique les types éligibles au connecteur (registre et défaut hors registre)', () => {
    expect(hasConnector({ bank: 'boursobank', type: 'current' })).toBe(true)
    expect(hasConnector({ bank: 'boursobank', type: 'savings' })).toBe(false)
    expect(hasConnector({ bank: 'caisseepargne', type: 'current' })).toBe(true)
    expect(hasConnector({ bank: 'caisseepargne', type: 'savings' })).toBe(false)
    expect(hasConnector({ bank: 'traderepublic', type: 'current' })).toBe(false)
    expect(hasConnector({ bank: 'traderepublic', type: 'investment' })).toBe(false)

    // Hors registre : courant et épargne éligibles par défaut, placement exclu.
    expect(hasConnector({ bank: 'credit-agricole', type: 'current' })).toBe(true)
    expect(hasConnector({ bank: 'credit-agricole', type: 'savings' })).toBe(true)
    expect(hasConnector({ bank: 'credit-agricole', type: 'investment' })).toBe(false)
  })

  it('identifie les types bruts internes propres à une banque', () => {
    expect(isInternalBankType('traderepublic', 'TRANSFER_IN')).toBe(true)
    expect(isInternalBankType('traderepublic', 'TRANSFER_OUT')).toBe(true)
    expect(isInternalBankType('traderepublic', 'CARD_TRANSACTION')).toBe(false)
    expect(isInternalBankType('traderepublic', undefined)).toBe(false)
    expect(isInternalBankType('boursobank', 'TRANSFER_IN')).toBe(false)
    expect(isInternalBankType('revolut', 'TRANSFER_IN')).toBe(false)
  })
})
