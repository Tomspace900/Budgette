import { describe, expect, it } from 'vitest'
import { type Account, accountOf, assignAccounts } from './accounts'
import { BOURSO, CAISSE_EPARGNE, CAISSE_EPARGNE_FILE_NAME, LIVRET } from './fixtures'
import { parseBankCsv } from './parsers'
import { reconcile } from './reconcile'
import { DEFAULT_SETTINGS, resolveCategory, SAVINGS } from './settings'
import type { Transaction } from './types'

const tx = (id: string, over: Partial<Transaction>): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: '2026-03-02',
  date: '2026-03-02',
  budgetMonth: '2026-03',
  amount: -1000,
  kind: 'transfer',
  flow: 'external',
  label: 'X',
  rawLabel: 'VIR X',
  isSalary: false,
  ...over,
})

describe('comptes des premiers imports', () => {
  // Opérations enregistrées avant que les comptes soient des réglages.
  const stored = [
    tx('b', { account: 'bourso', accountNumber: '00012345678' }),
    tx('l', { account: 'livretA', accountNumber: '00087654321' }),
    tx('c', { account: 'ce', accountNumber: '00011122233' }),
  ]

  it('gardent leur identifiant au réimport : rien ne change de compte', () => {
    const bourso = assignAccounts(parseBankCsv(BOURSO), [], stored)
    expect(bourso.accountIds).toEqual(['bourso'])
    expect(new Set(bourso.transactions.map((t) => t.account))).toEqual(new Set(['bourso']))
    expect(bourso.closingBalances).toEqual({ bourso: 149040 })
    expect(bourso.created).toEqual([])
    expect(assignAccounts(parseBankCsv(LIVRET), [], stored).accountIds).toEqual(['livretA'])
    expect(assignAccounts(parseBankCsv(CAISSE_EPARGNE, CAISSE_EPARGNE_FILE_NAME), [], stored).accountIds).toEqual(['ce'])
  })

  it('gardent leur type et leur nom sans réglage', () => {
    expect(accountOf('livretA')).toMatchObject({ bank: 'boursobank', type: 'savings', name: 'Livret A' })
    expect(accountOf('pea')).toMatchObject({ bank: 'traderepublic', type: 'investment' })
  })
})

describe('compte découvert à l’import', () => {
  it('un autre numéro chez la même banque est un compte nouveau, au type deviné', () => {
    const stored = [tx('b', { account: 'bourso', accountNumber: '00012345678' })]
    const ldds = BOURSO.replaceAll('00012345678;Perso', '00099999999;"LDDS"')
    const assigned = assignAccounts(parseBankCsv(ldds), [], stored)
    expect(assigned.accountIds).toEqual(['boursobank:00099999999'])
    expect(assigned.created).toEqual([
      { id: 'boursobank:00099999999', bank: 'boursobank', type: 'savings', name: 'LDDS', number: '00099999999' },
    ])
  })

  it('est retrouvé ensuite par son numéro', () => {
    const known: Account[] = [{ id: 'boursobank:00012345678', bank: 'boursobank', type: 'current', name: 'Perso', number: '00012345678' }]
    expect(assignAccounts(parseBankCsv(BOURSO), known, []).created).toEqual([])
  })

  it("un relevé Caisse d'Épargne renommé, sans numéro, retrouve le seul compte de la banque", () => {
    const known: Account[] = [
      { id: 'caisseepargne:00011122233', bank: 'caisseepargne', type: 'current', name: 'CE', number: '00011122233' },
    ]
    const assigned = assignAccounts(parseBankCsv(CAISSE_EPARGNE, 'releve.csv'), known, [])
    expect(assigned.accountIds).toEqual(['caisseepargne:00011122233'])
    expect(assigned.created).toEqual([])
  })
})

describe('type de compte', () => {
  const ldds: Account = { id: 'caisseepargne:555', bank: 'caisseepargne', type: 'savings', name: 'LDDS', number: '555' }

  it('un livret est de l’épargne, quelle que soit sa banque', () => {
    const t = tx('versement', { account: ldds.id, amount: 10000 })
    expect(resolveCategory(t, { ...DEFAULT_SETTINGS, accounts: [ldds] }).categoryId).toBe(SAVINGS)
  })

  it('un virement de livret retrouve son miroir dans une autre banque, sans mon nom', () => {
    const out = tx('vers-ldds', { account: 'bourso', amount: -10000, date: '2026-03-02' })
    const into = tx('ldds', { account: ldds.id, amount: 10000, date: '2026-03-03', bookedOn: '2026-03-03' })
    const [o, i] = reconcile([out, into], [], [ldds])
    expect(o).toMatchObject({ flow: 'internal', pairedWith: 'ldds' })
    // Le côté livret reste de l'épargne.
    expect(i).toMatchObject({ flow: 'external', pairedWith: 'vers-ldds' })
    // Compte courant, le même virement reste à un tiers.
    expect(reconcile([out, into])[0].flow).toBe('external')
  })
})
