import { describe, expect, it } from 'vitest'
import { type Account, accountOf, attachAccounts, candidateAccounts, declaredAccount } from './accounts'
import { BOURSO, CAISSE_EPARGNE, CAISSE_EPARGNE_FILE_NAME, TR } from './fixtures'
import { parseBankCsv } from './parsers'
import { reconcile } from './reconcile'
import { DEFAULT_SETTINGS, resolveCategory, SAVINGS, withAccountRules } from './settings'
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

const perso: Account = { id: 'a1', bank: 'boursobank', type: 'current', name: 'Perso', number: '000 1234 5678' }
const ce: Account = { id: 'a2', bank: 'caisseepargne', type: 'current', name: 'CE', number: '00011122233' }
const tr: Account = { id: 'a3', bank: 'traderepublic', type: 'current', name: 'TR' }
const pea: Account = { id: 'a4', bank: 'traderepublic', type: 'investment', name: 'PEA' }
const declared = [perso, ce, tr, pea]

describe('rattachement d’un relevé aux comptes déclarés', () => {
  it('par la banque et le numéro, quelle que soit sa mise en forme', () => {
    const bourso = parseBankCsv(BOURSO)
    expect(bourso.accounts.map((s) => declaredAccount(s, declared)?.id)).toEqual(['a1'])
    const file = parseBankCsv(CAISSE_EPARGNE, CAISSE_EPARGNE_FILE_NAME)
    expect(declaredAccount(file.accounts[0], declared)).toBe(ce)
    // Même numéro chez une autre banque : rien.
    expect(declaredAccount({ ...file.accounts[0], bank: 'boursobank' }, declared)).toBeUndefined()
  })

  it('sans numéro, Trade Republic va au compte déclaré du type donné par la ligne', () => {
    const file = parseBankCsv(TR)
    expect(file.accounts.map((s) => [s.key, declaredAccount(s, declared)?.id])).toEqual([
      ['tr', 'a3'],
      ['pea', 'a4'],
    ])
    // Deux comptes du même type : on ne choisit pas.
    expect(declaredAccount(file.accounts[0], [...declared, { ...tr, id: 'a5' }])).toBeUndefined()
  })

  it("un numéro inconnu ou un relevé Caisse d'Épargne renommé ne trouvent rien", () => {
    expect(declaredAccount(parseBankCsv(BOURSO.replaceAll('00012345678', '00099999999')).accounts[0], declared)).toBeUndefined()
    expect(declaredAccount(parseBankCsv(CAISSE_EPARGNE, 'releve.csv').accounts[0], declared)).toBeUndefined()
  })

  it('propose les comptes de la banque, sans numéro quand le relevé en donne un', () => {
    const bare: Account = { id: 'a6', bank: 'boursobank', type: 'savings', name: 'Livret' }
    const unknownNumber = parseBankCsv(BOURSO.replaceAll('00012345678', '00099999999')).accounts[0]
    expect(candidateAccounts(unknownNumber, [...declared, bare])).toEqual([bare])
    const renamed = parseBankCsv(CAISSE_EPARGNE, 'releve.csv').accounts[0]
    expect(candidateAccounts(renamed, declared)).toEqual([ce])
  })

  it('les opérations et les soldes prennent l’identifiant du compte déclaré', () => {
    const file = parseBankCsv(BOURSO)
    const attached = attachAccounts(file, new Map([[file.accounts[0].key, 'a1']]))
    expect(attached.accountIds).toEqual(['a1'])
    expect(attached.transactions.every((t) => t.account === 'a1')).toBe(true)
    expect(attached.closingBalances).toEqual({ a1: 149040 })
    expect(() => attachAccounts(file, new Map())).toThrow('non rattaché')
  })

  it('un compte retiré des réglages reste lisible, en compte courant', () => {
    expect(accountOf('a9', declared)).toMatchObject({ id: 'a9', type: 'current', name: 'a9' })
  })
})

describe('type de compte', () => {
  const ldds: Account = { id: 'caisseepargne:555', bank: 'caisseepargne', type: 'savings', name: 'LDDS', number: '555' }

  it('un livret reçoit sa règle d’épargne, quelle que soit sa banque', () => {
    const t = tx('versement', { account: ldds.id, amount: 10000 })
    const settings = { ...DEFAULT_SETTINGS, accounts: [ldds] }
    expect(resolveCategory(t, { ...settings, ...withAccountRules(settings) }).categoryId).toBe(SAVINGS)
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
