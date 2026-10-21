import { describe, expect, it } from 'vitest'
import { type Account, accountOf, statementFor } from './accounts'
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

const perso: Account = { id: 'a1', bank: 'boursobank', type: 'current', name: 'Perso' }
const tr: Account = { id: 'a3', bank: 'traderepublic', type: 'current', name: 'TR' }
const pea: Account = { id: 'a4', bank: 'traderepublic', type: 'investment', name: 'PEA' }
const ce: Account = { id: 'a2', bank: 'caisseepargne', type: 'current', name: 'CE' }
const ldds = BOURSO.replaceAll('00012345678;Perso', '00099999999;LDDS')

describe('import d’un relevé dans un compte', () => {
  it('rattache ses opérations et son solde au compte, qui apprend le numéro', () => {
    const { file, number } = statementFor(parseBankCsv(BOURSO), perso)
    expect(number).toBe('00012345678')
    expect(file.transactions).toHaveLength(8)
    expect(file.transactions.every((t) => t.account === 'a1')).toBe(true)
    expect(file.closingBalances).toEqual({ a1: 149040 })
  })

  it('vérifie ensuite le numéro, quelle que soit sa mise en forme', () => {
    const known = { ...perso, number: '000 1234 5678' }
    expect(statementFor(parseBankCsv(BOURSO), known).number).toBeUndefined()
    expect(() => statementFor(parseBankCsv(ldds), known)).toThrow('n° 00099999999, pas de « Perso »')
  })

  it('refuse le relevé d’une autre banque', () => {
    expect(() => statementFor(parseBankCsv(TR), perso)).toThrow('export Trade Republic, pas BoursoBank')
  })

  it('Trade Republic, sans numéro : la part du compte selon son type', () => {
    const parsed = parseBankCsv(TR)
    expect(statementFor(parsed, pea).file.transactions.map((t) => t.id)).toEqual(['tr:t3', 'tr:b1'])
    expect(statementFor(parsed, tr).file.transactions.every((t) => t.account === 'a3')).toBe(true)
    expect(() => statementFor(parsed, { ...tr, type: 'savings' })).toThrow('aucune opération de type épargne')
  })

  it('un export de plusieurs comptes se réduit au numéro connu, sinon est refusé', () => {
    const both = parseBankCsv(`${BOURSO}${ldds.split('\n').slice(1).join('\n')}`)
    expect(() => statementFor(both, perso)).toThrow('plusieurs comptes')
    const only = statementFor(both, { ...perso, number: '00012345678' }).file
    expect(only.transactions).toHaveLength(8)
    expect(only.accounts).toEqual([{ key: 'boursobank:00012345678', bank: 'boursobank', number: '00012345678' }])
  })

  it("un relevé Caisse d'Épargne renommé, sans numéro, passe sur la confiance", () => {
    const known = { ...ce, number: '00011122233' }
    expect(statementFor(parseBankCsv(CAISSE_EPARGNE, 'releve.csv'), known).file.transactions).toHaveLength(5)
    expect(statementFor(parseBankCsv(CAISSE_EPARGNE, CAISSE_EPARGNE_FILE_NAME), ce).number).toBe('00011122233')
  })

  it('un compte retiré des réglages reste lisible, en compte courant', () => {
    expect(accountOf('a9', [perso])).toMatchObject({ id: 'a9', type: 'current', name: 'a9' })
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
