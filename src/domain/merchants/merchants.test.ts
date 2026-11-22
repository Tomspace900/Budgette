import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../settings'
import { extractRuleTokens, matchMerchant, MERCHANTS, normalizeMerchantText } from './index'

describe('normalisation des libellés marchands', () => {
  it('retire accents, casse et bruit bancaire français', () => {
    expect(normalizeMerchantText('CARTE 04/10/26 CB*1234 CARREFOUR MARKET PARIS 15')).toBe('carrefour market paris 15')
    expect(normalizeMerchantText('PRLV SEPA ÉLECTRICITÉ DE FRANCE')).toBe('electricite de france')
    expect(normalizeMerchantText('CB SNCF CONNECT FACT 041026')).toBe('sncf connect')
    expect(normalizeMerchantText('PAIEMENT CB 12/09 DECATHLON LYON 98765432')).toBe('decathlon lyon')
    expect(normalizeMerchantText('VIR SEPA CAF DE PARIS')).toBe('caf de paris')
  })

  it("retire les préfixes d'intermédiaires uniquement suivis d'un texte", () => {
    expect(normalizeMerchantText('PAYPAL *SPOTIFY')).toBe('spotify')
    expect(normalizeMerchantText('CARTE 09/09/26 PAYPAL *STEAMGAMES')).toBe('steamgames')
    expect(normalizeMerchantText('SUMUP *CAFE DUPONT')).toBe('cafe dupont')
    expect(normalizeMerchantText('ZETTLE *BOULANGERIE PAUL')).toBe('boulangerie paul')
    expect(normalizeMerchantText('STRIPE *NOTION LABS')).toBe('notion labs')
    expect(normalizeMerchantText('PLUXEE *POKAWA')).toBe('pokawa')
    expect(normalizeMerchantText('SWILE *MONOPRIX')).toBe('monoprix')
    expect(normalizeMerchantText('EDENRED *FRANPRIX')).toBe('franprix')
    expect(normalizeMerchantText('LYDIA *CAFE DE LA GARE')).toBe('cafe de la gare')
    expect(normalizeMerchantText('APPLE PAY CARREFOUR')).toBe('carrefour')
    // Sans texte derrière, l'intermédiaire reste intact.
    expect(normalizeMerchantText('PRLV SEPA PAYPAL EUROPE')).toBe('paypal europe')
    expect(normalizeMerchantText('SWILE')).toBe('swile')
    expect(normalizeMerchantText('APPLE PAY')).toBe('apple pay')
  })

  it('extrait des jetons cliquables propres pour les règles', () => {
    expect(extractRuleTokens({ label: 'CARTE 04/10/26 CARREFOUR MARKET PARIS', rawLabel: 'CARTE 04/10/26 CARREFOUR MARKET PARIS' })).toEqual([
      'CARREFOUR',
      'MARKET',
      'PARIS',
    ])
    expect(extractRuleTokens({ label: 'PAYPAL *UBER EATS', rawLabel: 'CARTE 09/09/26 PAYPAL *UBER EATS' })).toEqual(['UBER', 'EATS'])
    expect(extractRuleTokens({ label: 'PRLV SEPA BOUYGUES TELECOM 123456', rawLabel: 'PRLV SEPA BOUYGUES TELECOM 123456' })).toEqual([
      'BOUYGUES',
      'TELECOM',
    ])
  })
})

describe('reconnaissance des enseignes', () => {
  it('fait primer les expressions multi-mots (PHRASE) sur les mots seuls (WORD)', () => {
    expect(matchMerchant({ kind: 'card', label: 'CARREFOUR MARKET PARIS' })?.id).toBe('carrefour-market')
    expect(matchMerchant({ kind: 'card', label: 'CARREFOUR PARIS' })?.id).toBe('carrefour')
    expect(matchMerchant({ kind: 'card', label: 'UBER EATS PARIS' })?.id).toBe('uber-eats')
    expect(matchMerchant({ kind: 'card', label: 'UBER TRIP' })?.id).toBe('uber')
    expect(matchMerchant({ kind: 'card', label: 'SNCF CONNECT' })?.id).toBe('sncf-connect')
    expect(matchMerchant({ kind: 'card', label: 'SNCF VOYAGEURS' })?.id).toBe('sncf')
    expect(matchMerchant({ kind: 'directDebit', label: 'FREE MOBILE' })?.id).toBe('free-mobile')
    expect(matchMerchant({ kind: 'directDebit', label: 'FREE' })?.id).toBe('free')
    expect(matchMerchant({ kind: 'card', label: 'FREE NOW PARIS' })?.id).toBe('free-now')
    // Une PHRASE présente dans rawLabel l'emporte sur un WORD présent dans label.
    expect(matchMerchant({ kind: 'card', label: 'CARREFOUR', rawLabel: 'CB CARREFOUR MARKET 12/09' })?.id).toBe('carrefour-market')
  })

  it('respecte strictement les frontières de mots', () => {
    expect(matchMerchant({ kind: 'card', label: 'FREELANCE PARIS' })).toBeUndefined()
    expect(matchMerchant({ kind: 'card', label: 'BOULANGERIE DU COIN' })).toBeUndefined()
    expect(matchMerchant({ kind: 'card', label: 'ACTIONNAIRE ASSOCIE' })).toBeUndefined()
    expect(matchMerchant({ kind: 'card', label: 'TOTALEMENT AUTRE CHOSE' })).toBeUndefined()
  })

  it('évite les faux positifs sur les virements, prénoms, retraits et intermédiaires', () => {
    // Virements ordinaires exclus par défaut.
    expect(matchMerchant({ kind: 'transfer', label: 'VIR CARREFOUR' })).toBeUndefined()
    expect(matchMerchant({ kind: 'transfer', label: 'VIR SNCF' })).toBeUndefined()
    expect(matchMerchant({ kind: 'withdrawal', label: 'RETRAIT DAB CARREFOUR' })).toBeUndefined()
    expect(matchMerchant({ kind: 'trade', label: 'ACHAT AMAZON' })).toBeUndefined()
    expect(matchMerchant({ kind: 'interest', label: 'INTERETS FREE' })).toBeUndefined()
    // Organismes publics autorisés sur les virements.
    expect(matchMerchant({ kind: 'transfer', label: 'VIR SEPA CAF DE PARIS' })?.id).toBe('caf')
    expect(matchMerchant({ kind: 'transfer', label: 'VIR DGFIP IMPOTS' })?.id).toBe('dgfip')
    // Prénoms seuls : jamais reconnus.
    for (const label of ['PAUL MARTIN', 'NICOLAS DUPONT', 'ALAN SMITH', 'CORA LEFEBVRE', 'JULES BERNARD']) {
      expect(matchMerchant({ kind: 'card', label })).toBeUndefined()
    }
    expect(matchMerchant({ kind: 'card', label: 'BOULANGERIE PAUL PARIS' })?.id).toBe('boulangerie-paul')
    // Intermédiaires : révèlent le marchand derrière, ou reconnaissent l'intermédiaire seul.
    expect(matchMerchant({ kind: 'card', label: 'PAYPAL *SPOTIFY' })?.id).toBe('spotify')
    expect(matchMerchant({ kind: 'card', label: 'PAYPAL *STEAMGAMES' })?.id).toBe('steam')
    expect(matchMerchant({ kind: 'directDebit', label: 'PRLV SEPA PAYPAL EUROPE' })?.id).toBe('paypal')
    expect(matchMerchant({ kind: 'card', label: 'Café Dupont', rawLabel: 'CARTE 03/09/26 SUMUP *CAFE DUPONT' })).toBeUndefined()
  })

  it('reconnaît les enseignes multi-catégories avec nom canonique sans categoryId', () => {
    for (const [label, name] of [
      ['AMZN Mktp FR', 'Amazon'],
      ['FNAC PARIS', 'Fnac'],
      ['CDISCOUNT BORDEAUX', 'Cdiscount'],
      ['CULTURA LYON', 'Cultura'],
      ['PRLV SEPA PAYPAL', 'PayPal'],
    ] as const) {
      const m = matchMerchant({ kind: 'card', label })
      expect(m?.name).toBe(name)
      expect(m?.categoryId).toBeUndefined()
    }
  })
})

describe('intégrité du catalogue des enseignes', () => {
  const validCategories = new Set(DEFAULT_SETTINGS.categories.map((c) => c.id))

  it('contient des identifiants uniques et des catégories valides dans DEFAULT_SETTINGS', () => {
    expect(MERCHANTS.length).toBeGreaterThanOrEqual(150)
    const ids = new Set<string>()
    for (const m of MERCHANTS) {
      expect(m.id).toMatch(/^[a-z0-9-]+$/)
      expect(ids.has(m.id), `id en doublon : ${m.id}`).toBe(false)
      ids.add(m.id)
      expect(m.name.trim().length).toBeGreaterThan(0)
      expect(m.aliases.length).toBeGreaterThan(0)
      if (m.categoryId !== undefined) {
        expect(validCategories.has(m.categoryId), `catégorie invalide ${m.categoryId} pour ${m.id}`).toBe(true)
      }
    }
    const multiCategory = MERCHANTS.filter((m) => m.categoryId === undefined)
    expect(multiCategory.length).toBeGreaterThanOrEqual(15)
  })

  it('interdit les alias WORD < 3 caractères, mal normalisés ou en doublon', () => {
    const seen = new Map<string, string>()
    for (const m of MERCHANTS) {
      for (const alias of m.aliases) {
        expect(alias, `alias vide pour ${m.id}`).not.toBe('')
        expect(alias, `alias mal normalisé « ${alias} » pour ${m.id}`).toMatch(/^[a-z0-9]+(?: [a-z0-9]+)*$/)
        const words = alias.split(' ')
        if (words.length === 1) {
          expect(alias.length, `alias WORD trop court « ${alias} » pour ${m.id}`).toBeGreaterThanOrEqual(3)
        }
        const owner = seen.get(alias)
        expect(owner, `alias « ${alias} » partagé entre ${owner} et ${m.id}`).toBeUndefined()
        seen.set(alias, m.id)
      }
    }
  })
})
