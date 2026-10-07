import { describe, expect, it } from 'vitest'
import { proposeAccounts } from './accounts'
import { BOURSO, TR } from './fixtures'
import {
  accountIdFor,
  buildSettings,
  type DraftAccount,
  draftCushion,
  draftTotals,
  initialDraft,
  type OnboardingDraft,
  stepError,
} from './onboarding'
import { parseBankCsv } from './parsers'
import { cushionTarget, isRequiredCategory, normalizeSettings, targetsFor } from './settings'

const account = (key: string, over: Partial<DraftAccount>): DraftAccount => ({
  key,
  bank: 'boursobank',
  type: 'current',
  name: key,
  ...over,
})

/** Un démarrage complet : quatre comptes, un budget chiffré. */
function filled(): OnboardingDraft {
  const draft = initialDraft('2026-09')
  return {
    ...draft,
    name: 'Camille Dupont',
    accounts: [
      account('courant', { name: 'Compte courant' }),
      account('livret', { type: 'savings', name: 'Livret A', goal: 'livret' }),
      account('tr', { bank: 'traderepublic', name: 'Trade Republic' }),
      account('pea', { bank: 'traderepublic', type: 'investment', name: 'PEA' }),
    ],
    envelopes: [
      { id: 'essential', name: 'Essentiel', amount: 25_000 },
      { id: 'pleasure', name: 'Plaisirs', amount: 27_000 },
    ],
    incomes: [{ id: 'salary', name: 'Salaire', amount: 273_730 }],
    planned: [
      { id: 'rent', name: 'Loyer', period: 'monthly', amount: 95_000 },
      { id: 'insurance', name: 'Assurance habitation', period: 'yearly', amount: 18_500 },
    ],
    goals: [
      { id: 'dca', name: 'Investissement PEA', type: 'investment', amount: 30_000 },
      { id: 'livret', name: 'Provision voyages', type: 'savings', amount: 25_000 },
    ],
    livretFloor: 600_000,
  }
}

describe('démarrage', () => {
  it('écrit des réglages que la normalisation laisse tels quels', () => {
    const settings = buildSettings(filled())
    expect(normalizeSettings(settings)).toBe(settings)
    expect(settings.startMonth).toBe('2026-09')
    expect(settings.ownerNames).toEqual(['Camille Dupont'])
    expect(settings.livretFloor).toBe(600_000)
    expect(settings.targetHistory).toHaveLength(1)
    expect(settings.targetHistory[0].from).toBe('2026-09')
  })

  it('prévoit la marge du budget saisi, une annuelle comptant pour un douzième', () => {
    const draft = filled()
    const settings = buildSettings(draft)
    const expected = 273_730 - 95_000 - Math.round(18_500 / 12) - 52_000 - 55_000
    expect(draftCushion(draft)).toBe(expected)
    expect(draftTotals(draft)).toEqual({ incomes: 273_730, planned: 96_542, envelopes: 52_000, goals: 55_000, cushion: expected })
    expect(cushionTarget(settings, targetsFor(settings, '2026-10'))).toBe(expected)
  })

  it('donne leur règle au livret et au PEA, rattachée à leur objectif, et aucune autre', () => {
    const settings = buildSettings(filled())
    expect(settings.rules).toEqual([
      { id: 'account-boursobank:livret-a', account: 'boursobank:livret-a', categoryId: 'savings', plannedId: 'livret' },
      { id: 'account-pea', account: 'pea', categoryId: 'investment', plannedId: 'dca' },
    ])
    expect(settings.accountRules).toEqual(['boursobank:livret-a', 'pea'])
  })

  it('garde les catégories indispensables même décochées', () => {
    const draft = filled()
    const settings = buildSettings({ ...draft, categories: draft.categories.map((c) => ({ ...c, enabled: false })) })
    expect(settings.categories.map((c) => c.id)).toEqual(['misc', 'otherIncome', 'internal'])
    expect(settings.categories.every((c) => isRequiredCategory(c.id))).toBe(true)
  })

  it("rend une dépense à la première enveloppe quand la sienne n'existe plus", () => {
    const draft = filled()
    const settings = buildSettings({ ...draft, envelopes: [{ id: 'pleasure', name: 'Plaisirs', amount: 0 }] })
    expect(settings.categories.find((c) => c.id === 'housing')?.part).toBe('pleasure')
    expect(normalizeSettings(settings)).toBe(settings)
  })

  it('sans revenu prévu, ne désigne aucun revenu de référence', () => {
    const settings = buildSettings({ ...filled(), incomes: [] })
    expect(settings.incomes).toEqual([])
    expect('referenceIncome' in settings).toBe(false)
    expect(normalizeSettings(settings)).toBe(settings)
  })
})

describe('comptes saisis, puis importés', () => {
  it('Trade Republic garde les identifiants de ses relevés et se retrouve à coup sûr', () => {
    const { accounts } = buildSettings(filled())
    const tr = parseBankCsv(TR)
    expect(proposeAccounts(tr.accounts, accounts!, []).every((p) => p.sure && p.match === p.account.id)).toBe(true)
  })

  it('un compte BoursoBank sans numéro est proposé au premier import', () => {
    const { accounts } = buildSettings(filled())
    const bourso = parseBankCsv(BOURSO)
    expect(proposeAccounts(bourso.accounts, accounts!, [])).toEqual([
      expect.objectContaining({ match: 'boursobank:compte-courant', sure: false }),
    ])
  })

  it('deux comptes au même nom reçoivent deux identifiants', () => {
    expect(accountIdFor({ bank: 'boursobank', type: 'current', name: 'Épargne' }, [])).toBe('boursobank:epargne')
    expect(accountIdFor({ bank: 'boursobank', type: 'current', name: 'Épargne' }, ['boursobank:epargne'])).toBe(
      'boursobank:epargne-2',
    )
    expect(accountIdFor({ bank: 'traderepublic', type: 'current', name: 'x' }, ['tr'])).toBe('tr-2')
  })
})

describe('étapes', () => {
  it('bloque tant que le nom, un compte ou un nom de ligne manque', () => {
    const draft = initialDraft('2026-09')
    expect(stepError(draft, 'name')).toBe('Nom manquant')
    expect(stepError(draft, 'accounts')).toBe('Au moins un compte')
    expect(stepError({ ...draft, accounts: [account('a', { name: ' ' })] }, 'accounts')).toBe('Compte sans nom')
    expect(stepError({ ...draft, accounts: [account('a', { name: 'Bourso' }), account('b', { name: 'bourso ' })] }, 'accounts')).toBe(
      'Deux comptes portent le même nom',
    )
    expect(stepError({ ...draft, envelopes: [] }, 'categories')).toBe('Au moins une enveloppe')
    expect(stepError({ ...draft, planned: [{ id: 'x', name: '', period: 'monthly', amount: 0 }] }, 'budget')).toBe('Ligne sans nom')
    expect(stepError(draft, 'summary')).toBe('Nom manquant')
    expect(stepError(filled(), 'summary')).toBeNull()
  })

  it('ignore une catégorie décochée sans nom', () => {
    const draft = filled()
    const categories = draft.categories.map((c) => (c.id === 'kids' ? { ...c, name: '', enabled: false } : c))
    expect(stepError({ ...draft, categories }, 'categories')).toBeNull()
  })
})
