import { describe, expect, it } from 'vitest'
import { computeMonth } from './budget'
import { parseBankCsv } from './parsers'
import { reconcile } from './reconcile'
import { DEFAULT_SETTINGS, type Settings } from './settings'

// Relevés fictifs, au format exact des exports réels.
const HEADER =
  '"Date Opération";"Date Valeur";Libellé;"Libellé Suggéré";Catégorie;"Catégorie Parente";Solde;Commentaire;"Numéro Compte";"Libellé Compte";Solde;Pointage'
const row = (date: string, label: string, suggested: string, category: string, parent: string, amount: string, balance: string, account = '00012345678;Perso') =>
  `${date};${date};"${label}";"${suggested}";"${category}";"${parent}";"${amount}";;${account};${balance};Non`

const BOURSO = `﻿${[
  HEADER,
  row('2026-03-05', 'CARTE 04/03/26 BOULANGERIE PAUL CB*1234', 'Paul', 'Alimentation', 'Vie quotidienne', '-3,20', '1490.40'),
  row('2026-03-05', 'CARTE 04/03/26 BOULANGERIE PAUL CB*1234', 'Paul', 'Alimentation', 'Vie quotidienne', '-3,20', '1490.40'),
  row('2026-03-04', 'PRLV SEPA ORANGE', 'Orange', 'Téléphonie', 'Abonnements & téléphonie', '-29,99', '1496.80'),
  row('2026-03-03', 'VIR SEPA DUPONT Camille', 'Vir Sepa Dupont Camille', 'Epargne', "Dépenses d'épargne", '-300,00', '1526.79'),
  row('2026-03-02', 'VIR Virement depuis Perso', 'Vir Virement Depuis Perso', 'Mouvements internes débiteurs', 'Mouvements internes débiteurs', '-250,00', '1826.79'),
  row('2026-03-02', 'VIR INST MARTIN IMMOBILIER', 'Vir Inst Martin Immobilier', 'Virements émis', 'Virements émis', '-800,00', '1826.79'),
  row('2026-03-02', 'CARTE 28/02/26 MONOPRIX CB*1234', 'Monoprix', 'Alimentation', 'Vie quotidienne', '-23,21', '1826.79'),
  row('2026-02-27', 'VIR INST ACME SAS', 'Vir Inst Acme Sas', 'Salaire fixe', 'Revenus du travail', '2 500,00', '2900.00'),
].join('\n')}\n`

const LIVRET = [
  HEADER,
  row('2026-03-02', 'VIR Virement depuis Perso', 'Vir Virement Depuis Perso', 'Mouvements internes créditeurs', 'Mouvements internes créditeurs', '250,00', '5250', '00087654321;"LIVRET A"'),
].join('\n')

const TR = [
  '"datetime","date","account_type","category","type","asset_class","name","symbol","shares","price","amount","fee","tax","currency","original_amount","original_currency","fx_rate","description","transaction_id","counterparty_name","counterparty_iban","payment_reference","mcc_code"',
  '"2026-03-01T04:00:00Z","2026-03-01","DEFAULT","CASH","INTEREST_PAYMENT","","","","","","0.500000","","-0.10","EUR","","","","Interest payment","i1","","","",""',
  '"2026-03-03T09:00:00Z","2026-03-03","DEFAULT","CASH","TRANSFER_INBOUND","","M DUPONT CAMILLE","","","","300.000000","","","EUR","","","","Incoming transfer","t1","M DUPONT CAMILLE","FR7612345000010001234567801","",""',
  '"2026-03-03T10:00:00Z","2026-03-03","DEFAULT","CASH","TRANSFER_OUT","","","","","","-280.500000","","","EUR","","","","Versement PEA","t2","","","",""',
  '"2026-03-03T10:00:00Z","2026-03-03","PEA","CASH","TRANSFER_IN","","","","","","280.500000","","","EUR","","","","Versement PEA","t3","","","",""',
  '"2026-03-03T10:00:01Z","2026-03-03","PEA","TRADING","BUY","FUND","MSCI World","IE000000000","10","28.05","-280.50","","","EUR","","","","Savings plan execution IE000000000","b1","","","",""',
  '"2026-03-06T12:00:00Z","2026-03-06","DEFAULT","CASH","CARD_TRANSACTION","","SARL EXEMPLE","","","","-42.300000","","","EUR","","","","SUPER MARCHE    1234567","c1","","","","5411"',
  '"2026-03-07T20:00:00Z","2026-03-07","DEFAULT","CASH","CARD_TRANSACTION","","LE BISTROT","","","","-18.000000","","","EUR","","","","LE BISTROT","c2","","","","5812"',
].join('\n')

describe('BoursoBank', () => {
  const parsed = parseBankCsv(BOURSO)

  it('lit le montant en colonne 6, au format français', () => {
    expect(parsed.bank).toBe('boursobank')
    expect(parsed.transactions).toHaveLength(8)
    expect(parsed.transactions.at(-1)).toMatchObject({ amount: 250000, isSalary: true, budgetMonth: '2026-03' })
    expect(parsed.closingBalances.bourso).toBe(149040)
  })

  it('vérifie que le solde comptable suit les montants', () => {
    expect(parsed.balanceCheck).toEqual({ checkedDays: 4, mismatches: [] })
    const shifted = parseBankCsv(BOURSO.replace('1496.80', '1500.00'))
    expect(shifted.balanceCheck!.mismatches).toEqual(['2026-03-04', '2026-03-05'])
  })

  it("date une carte du jour d'achat, et rattache le mois en conséquence", () => {
    const monoprix = parsed.transactions.find((t) => t.label === 'Monoprix')!
    expect(monoprix).toMatchObject({ kind: 'card', bookedOn: '2026-03-02', date: '2026-02-28', budgetMonth: '2026-02' })
  })

  it('garde deux opérations identiques distinctes, et stables au réimport', () => {
    const ids = parsed.transactions.map((t) => t.id)
    expect(new Set(ids).size).toBe(8)
    expect(parseBankCsv(BOURSO).transactions.map((t) => t.id)).toEqual(ids)
  })

  it('neutralise les mouvements internes et reconnaît le Livret A', () => {
    expect(parsed.transactions.filter((t) => t.flow === 'internal').map((t) => t.amount)).toEqual([-25000])
    const livret = parseBankCsv(LIVRET)
    expect(livret.accounts).toEqual(['livretA'])
    expect(livret.closingBalances.livretA).toBe(525000)
  })

  it('refuse un fichier au mauvais format', () => {
    expect(() => parseBankCsv('a;b;c\n1;2;3')).toThrow('Format non reconnu')
    expect(() => parseBankCsv(BOURSO.replace('Pointage', 'Autre'))).toThrow("l'en-tête")
  })
})

describe('Trade Republic', () => {
  const parsed = parseBankCsv(TR)

  it('distingue carte, ordres, intérêts et virements', () => {
    expect(parsed.bank).toBe('traderepublic')
    expect(parsed.accounts.sort()).toEqual(['pea', 'tr'])
    const kinds = Object.fromEntries(parsed.transactions.map((t) => [t.id, t.kind]))
    expect(kinds).toEqual({ 'tr:i1': 'interest', 'tr:t1': 'transfer', 'tr:t2': 'transfer', 'tr:t3': 'transfer', 'tr:b1': 'trade', 'tr:c1': 'card', 'tr:c2': 'card' })
    expect(parsed.transactions.find((t) => t.id === 'tr:c1')).toMatchObject({ amount: -4230, mcc: '5411', label: 'SUPER MARCHE' })
    expect(parsed.transactions.find((t) => t.id === 'tr:b1')).toMatchObject({ account: 'pea', amount: -28050 })
  })
})

describe('rapprochement et budget', () => {
  const all = reconcile([BOURSO, LIVRET, TR].flatMap((csv) => parseBankCsv(csv).transactions))
  const find = (predicate: (t: (typeof all)[number]) => boolean) => all.find(predicate)!

  it('apparie le virement vers Trade Republic et laisse le reste à mon nom', () => {
    const out = find((t) => t.account === 'bourso' && t.amount === -30000)
    expect(out).toMatchObject({ flow: 'internal', pairedWith: 'tr:t1' })
    expect(find((t) => t.id === 'tr:t1')).toMatchObject({ flow: 'internal', pairedWith: out.id })
  })

  it('apparie le Livret A au compte courant', () => {
    const livret = find((t) => t.account === 'livretA')
    expect(find((t) => t.id === livret.pairedWith)).toMatchObject({ account: 'bourso', amount: -25000, flow: 'internal' })
  })

  it('calcule le mois : postes, enveloppe, coussin, DCA', () => {
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      rules: [{ id: 'u-rent', lineId: 'rent', contains: 'MARTIN IMMOBILIER' }, ...DEFAULT_SETTINGS.rules],
      targetHistory: [
        {
          from: '2026-01',
          targets: { salary: 250000, envelope: 40000, envelopeGroceries: 25000, dca: 30000, livretProvision: 25000, lines: { rent: 80000, telecom: 3000 } },
        },
      ],
    }
    const b = computeMonth(all, '2026-03', settings, new Set())
    const line = (id: string) => b.lines.find((l) => l.id === id)!
    expect(line('salary').actual).toBe(250000)
    expect(line('rent').actual).toBe(80000)
    expect(line('telecom').actual).toBe(2999)
    expect(line('dca').actual).toBe(28050)
    expect(line('livret').actual).toBe(25000)
    expect(b.envelope).toMatchObject({ spent: 6030, left: 33970 })
    expect(b.envelope.parts.map((p) => p.actual)).toEqual([4230, 1800])
    // 2500 de salaire − 800 − 29,99 − 300 vers Trade Republic − 250 de provision − 6,40 de boulangerie.
    expect(b.cushion.target).toBe(250000 - 80000 - 3000 - 25000 - 40000 - 30000)
    expect(b.cushion.left).toBe(250000 - 80000 - 2999 - 30000 - 25000 - 640)
    expect(b.cushion.unplanned).toHaveLength(2)
  })
})
