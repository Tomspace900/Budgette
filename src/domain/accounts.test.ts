import { describe, expect, it } from 'vitest'
import { type Account, accountOf, assignAccounts, defaultChoices, freeAccountId, newAccountId, proposeAccounts } from './accounts'
import { BOURSO, CAISSE_EPARGNE, CAISSE_EPARGNE_FILE_NAME, LIVRET, TR } from './fixtures'
import { parseBankCsv } from './parsers'
import { reconcile } from './reconcile'
import { DEFAULT_SETTINGS, resolveCategory, SAVINGS, withAccountRules } from './settings'
import type { ParsedFile, Transaction } from './types'

const BOURSO_ID = 'boursobank:00012345678'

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

/** Import sans rien demander : chaque compte lu va au compte proposé, sinon devient nouveau. */
const importAs = (file: ParsedFile, accounts: Account[], stored: Transaction[]) =>
  assignAccounts(file, defaultChoices(proposeAccounts(file.accounts, accounts, stored)))

describe('comptes des premiers imports', () => {
  // Opérations enregistrées avant que les comptes soient des réglages.
  const stored = [
    tx('b', { account: 'bourso', accountNumber: '00012345678' }),
    tx('l', { account: 'livretA', accountNumber: '00087654321' }),
    tx('c', { account: 'ce', accountNumber: '00011122233' }),
  ]

  it('sont retrouvés par leur numéro, sans rien demander, et gardent leur identifiant', () => {
    const bourso = parseBankCsv(BOURSO)
    expect(proposeAccounts(bourso.accounts, [], stored)).toEqual([{ account: bourso.accounts[0], match: 'bourso', sure: true }])
    const assigned = importAs(bourso, [], stored)
    expect(assigned.accountIds).toEqual(['bourso'])
    expect(new Set(assigned.transactions.map((t) => t.account))).toEqual(new Set(['bourso']))
    expect(assigned.closingBalances).toEqual({ bourso: 149040 })
    expect(assigned.created).toEqual([])
    expect(importAs(parseBankCsv(LIVRET), [], stored).accountIds).toEqual(['livretA'])
    expect(importAs(parseBankCsv(CAISSE_EPARGNE, CAISSE_EPARGNE_FILE_NAME), [], stored).accountIds).toEqual(['ce'])
  })

  it('gardent leur type et leur nom sans réglage', () => {
    expect(accountOf('livretA')).toMatchObject({ bank: 'boursobank', type: 'savings', name: 'Livret A' })
    expect(accountOf('pea')).toMatchObject({ bank: 'traderepublic', type: 'investment' })
  })
})

describe('compte inconnu à l’import', () => {
  it('un autre numéro chez la même banque est à confirmer, proposé comme compte nouveau au type deviné', () => {
    const stored = [tx('b', { account: 'bourso', accountNumber: '00012345678' })]
    const ldds = parseBankCsv(BOURSO.replaceAll('00012345678;Perso', '00099999999;"LDDS"'))
    const [proposal] = proposeAccounts(ldds.accounts, [], stored)
    expect(proposal).toEqual({
      account: { id: 'boursobank:00099999999', bank: 'boursobank', type: 'savings', name: 'LDDS', number: '00099999999' },
      match: undefined,
      sure: false,
    })
  })

  it('prend le nom et le type confirmés, ou rejoint le compte existant choisi', () => {
    const file = parseBankCsv(BOURSO)
    const created = { ...file.accounts[0], name: 'Joint', type: 'current' as const }
    expect(assignAccounts(file, [{ id: BOURSO_ID, create: created }]).created).toEqual([created])
    const merged = assignAccounts(file, [{ id: BOURSO_ID, target: 'bourso' }])
    expect(merged).toMatchObject({ accountIds: ['bourso'], created: [] })
    expect(merged.transactions.every((t) => t.account === 'bourso')).toBe(true)
  })

  it('un compte créé est retrouvé ensuite par son numéro', () => {
    const known: Account[] = [{ id: BOURSO_ID, bank: 'boursobank', type: 'current', name: 'Perso', number: '00012345678' }]
    expect(proposeAccounts(parseBankCsv(BOURSO).accounts, known, [])[0]).toMatchObject({ match: BOURSO_ID, sure: true })
  })

  it("un relevé Caisse d'Épargne renommé, sans numéro, propose le seul compte de la banque, à confirmer", () => {
    const known: Account[] = [
      { id: 'caisseepargne:00011122233', bank: 'caisseepargne', type: 'current', name: 'CE', number: '00011122233' },
    ]
    const [proposal] = proposeAccounts(parseBankCsv(CAISSE_EPARGNE, 'releve.csv').accounts, known, [])
    expect(proposal).toMatchObject({ match: 'caisseepargne:00011122233', sure: false })
  })

  it('un compte nouveau prend un identifiant libre', () => {
    expect(freeAccountId('ce', ['bourso'])).toBe('ce')
    expect(freeAccountId('ce', ['ce', 'ce-2'])).toBe('ce-3')
  })
})

describe('type de compte', () => {
  const ldds: Account = { id: 'caisseepargne:555', bank: 'caisseepargne', type: 'savings', name: 'LDDS', number: '555' }

  it('un livret reçoit sa règle d’épargne, quelle que soit sa banque', () => {
    const t = tx('versement', { account: ldds.id, amount: 10000 })
    const settings = { ...DEFAULT_SETTINGS, accounts: [ldds] }
    expect(resolveCategory(t, { ...settings, ...withAccountRules(settings, [ldds]) }).categoryId).toBe(SAVINGS)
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

describe('compte créé à la main, puis importé', () => {
  const manual = (accounts: Pick<Account, 'bank' | 'type' | 'name'>[]) =>
    accounts.reduce<Account[]>((list, a) => [...list, { ...a, id: newAccountId(a, list.map((x) => x.id)) }], [])

  it('Trade Republic garde les identifiants de ses relevés et se retrouve à coup sûr', () => {
    const accounts = manual([
      { bank: 'traderepublic', type: 'current', name: 'Trade Republic' },
      { bank: 'traderepublic', type: 'investment', name: 'PEA' },
    ])
    expect(accounts.map((a) => a.id)).toEqual(['tr', 'pea'])
    const tr = parseBankCsv(TR)
    expect(proposeAccounts(tr.accounts, accounts, []).every((p) => p.sure && p.match === p.account.id)).toBe(true)
  })

  it('un compte BoursoBank sans numéro est proposé au premier import', () => {
    const accounts = manual([{ bank: 'boursobank', type: 'current', name: 'Compte courant' }])
    expect(accounts[0].id).toBe('boursobank:compte-courant')
    expect(proposeAccounts(parseBankCsv(BOURSO).accounts, accounts, [])).toEqual([
      expect.objectContaining({ match: 'boursobank:compte-courant', sure: false }),
    ])
  })

  it('deux comptes au même nom reçoivent deux identifiants', () => {
    const accounts = manual([
      { bank: 'boursobank', type: 'savings', name: 'Épargne' },
      { bank: 'boursobank', type: 'savings', name: 'épargne' },
      { bank: 'traderepublic', type: 'current', name: 'TR' },
      { bank: 'traderepublic', type: 'current', name: 'TR 2' },
    ])
    expect(accounts.map((a) => a.id)).toEqual(['boursobank:epargne', 'boursobank:epargne-2', 'tr', 'tr-2'])
  })
})
