import { describe, expect, it } from 'vitest'
import {
  accountNumberOf,
  bankOfAspsp,
  closingBalance,
  duplicatePairs,
  type EbTransaction,
  isSynced,
  sessionAccount,
  sessionAccounts,
  toTransactions,
  withoutOtherSource,
} from './enableBanking'

// Réponses fictives, au format de l'API.
const tx = (over: Partial<EbTransaction>): EbTransaction => ({
  entry_reference: 'ref-1',
  transaction_amount: { currency: 'EUR', amount: '12.50' },
  credit_debit_indicator: 'DBIT',
  status: 'BOOK',
  booking_date: '2026-10-02',
  value_date: '2026-10-02',
  remittance_information: ['CARTE 30/09/26 MONOPRIX CB*1234'],
  ...over,
})

const BOURSO = { account: 'boursobank:00012345678', bank: 'boursobank' as const, accountNumber: '00012345678' }

describe('banques et comptes', () => {
  it('reconnaît les banques que Budgette sait lire', () => {
    expect(bankOfAspsp('Boursorama')).toBe('boursobank')
    expect(bankOfAspsp('BoursoBank')).toBe('boursobank')
    expect(bankOfAspsp("Caisse d'Epargne Ile-de-France")).toBe('caisseepargne')
    expect(bankOfAspsp('Caisse d’Épargne')).toBe('caisseepargne')
    expect(bankOfAspsp('Trade Republic')).toBe('traderepublic')
    expect(bankOfAspsp('Crédit Agricole')).toBeUndefined()
  })

  it("tire d'un IBAN français le numéro de compte des relevés", () => {
    expect(accountNumberOf('FR76 3000 4000 0100 0123 4567 890')).toBe('00012345678')
    expect(accountNumberOf('DE89370400440532013000')).toBe('DE89370400440532013000')
    expect(accountNumberOf(null)).toBeUndefined()
  })

  it('ne prend pas le nom du titulaire pour nom de compte courant', () => {
    // Tel que BoursoBank et Trade Republic le renvoient.
    expect(sessionAccount({ uid: 'u', account_id: { iban: 'FR7630004000010001234567890' }, name: 'M DUPONT CAMILLE', cash_account_type: 'CACC' }, 'boursobank').name).toBe('BoursoBank')
    expect(sessionAccount({ uid: 'c', name: 'Carte Visa Ultim - MR CAMILLE DUPONT', cash_account_type: 'CARD' }, 'boursobank').name).toBe('Carte Visa Ultim')
  })

  it("propose un compte comme le ferait un relevé, type deviné d'après le nom", () => {
    expect(sessionAccount({ uid: 'u1', account_id: { iban: 'FR7630004000010001234567890' }, name: 'Livret A' }, 'boursobank')).toEqual({
      id: 'boursobank:00012345678',
      bank: 'boursobank',
      type: 'savings',
      name: 'Livret A',
      number: '00012345678',
    })
    expect(sessionAccount({ uid: 'u2', account_id: null, name: null }, 'caisseepargne')).toMatchObject({
      id: 'caisseepargne:u2',
      type: 'current',
      name: "Caisse d'Épargne",
    })
  })
})

describe('opérations', () => {
  it('lit une carte BoursoBank comme le relevé : date d’achat, nom du marchand, montant signé', () => {
    const [t] = toTransactions([tx({})], BOURSO)
    expect(t).toMatchObject({
      id: 'eb:boursobank:00012345678:ref-1',
      account: BOURSO.account,
      bookedOn: '2026-10-02',
      date: '2026-09-30',
      budgetMonth: '2026-09',
      amount: -1250,
      kind: 'card',
      label: 'MONOPRIX',
      rawLabel: 'CARTE 30/09/26 MONOPRIX CB*1234',
      accountNumber: '00012345678',
    })
    expect(isSynced(t.id)).toBe(true)
  })

  it('signe le montant selon le sens, même quand la banque le donne déjà signé', () => {
    const [debit, credit] = toTransactions(
      [
        tx({ entry_reference: 'a', transaction_amount: { currency: 'EUR', amount: '-8.00' } }),
        tx({ entry_reference: 'b', credit_debit_indicator: 'CRDT', transaction_amount: { currency: 'EUR', amount: '2500.00' } }),
      ],
      BOURSO,
    )
    expect(debit.amount).toBe(-800)
    expect(credit.amount).toBe(250000)
  })

  it('écarte les opérations en attente et celles sans date ni montant lisibles', () => {
    const read = toTransactions(
      [
        tx({ status: 'PDNG' }),
        tx({ booking_date: null, value_date: null, transaction_date: null }),
        tx({ transaction_amount: { currency: 'EUR', amount: '' } }),
      ],
      BOURSO,
    )
    expect(read).toEqual([])
  })

  it("prend le nom du tiers quand le libellé ne dit rien, et garde l'IBAN du tiers", () => {
    const [t] = toTransactions(
      [
        tx({
          credit_debit_indicator: 'CRDT',
          remittance_information: ['REF 88412'],
          debtor: { name: 'EMPLOYEUR SA' },
          debtor_account: { iban: 'FR76 1111 2222 3333 4444 5555 666' },
        }),
      ],
      BOURSO,
    )
    expect(t).toMatchObject({ label: 'EMPLOYEUR SA', counterpartyName: 'EMPLOYEUR SA', counterpartyIban: 'FR7611112222333344445555666' })
  })

  it('se rabat sur la note de la banque quand le motif est vide, et garde le code marchand', () => {
    const [t] = toTransactions(
      [tx({ remittance_information: null, note: 'Carrefour City', merchant_category_code: '5411' })],
      { account: 'tr', bank: 'traderepublic' },
    )
    expect(t).toMatchObject({ label: 'Carrefour City', rawLabel: 'Carrefour City', mcc: '5411' })
  })

  it('garde la première ligne du motif pour libellé, les suivantes en note, et le nom du tiers d’un virement', () => {
    const [prlv, vir] = toTransactions(
      [
        tx({ entry_reference: 'a', remittance_information: ['PRLV SEPA MAIF 79038 NIORT CEDEX', 'ECHEANCE OCTOBRE 2026', 'RUM 001'] }),
        tx({ entry_reference: 'b', credit_debit_indicator: 'CRDT', remittance_information: ['VIR les retrouvailles', 'DURAND PAUL'] }),
      ],
      BOURSO,
    )
    expect(prlv).toMatchObject({ kind: 'directDebit', rawLabel: 'PRLV SEPA MAIF 79038 NIORT CEDEX', note: 'ECHEANCE OCTOBRE 2026 · RUM 001' })
    expect(vir).toMatchObject({ kind: 'transfer', label: 'les retrouvailles', counterpartyName: 'DURAND PAUL' })
  })

  it('distingue une carte sans IBAN, qui prend le numéro du compte courant de la session', () => {
    const [courant, carte] = sessionAccounts(
      [
        { uid: 'u1', account_id: { iban: 'FR7630004000010001234567890' }, name: 'Perso', cash_account_type: 'CACC' },
        { uid: 'u2', name: 'VISA', cash_account_type: 'CARD', identification_hash: 'h' },
      ],
      'boursobank',
    )
    expect(courant.id).toBe('boursobank:00012345678')
    expect(carte).toMatchObject({ id: 'boursobank:carte:h', name: 'Carte VISA', number: '00012345678' })
  })

  it("lit une carte Caisse d'Épargne et sa date de facture", () => {
    const [t] = toTransactions(
      [tx({ remittance_information: ['CB EASYJET AIR KD4 FACT 120826'], booking_date: '2026-08-14' })],
      { account: 'ce', bank: 'caisseepargne' },
    )
    expect(t).toMatchObject({ kind: 'card', label: 'EASYJET AIR KD4', date: '2026-08-12', budgetMonth: '2026-08' })
  })

  it('donne des identifiants stables, même sans référence de la banque', () => {
    const raw = [tx({ entry_reference: null }), tx({ entry_reference: null })]
    const ids = toTransactions(raw, BOURSO).map((t) => t.id)
    expect(new Set(ids).size).toBe(2)
    expect(toTransactions(raw, BOURSO).map((t) => t.id)).toEqual(ids)
  })
})

describe('soldes', () => {
  it('préfère le solde comptable au solde disponible', () => {
    expect(
      closingBalance(
        [
          { balance_amount: { currency: 'EUR', amount: '120.00' }, balance_type: 'CLAV' },
          { balance_amount: { currency: 'EUR', amount: '100.40' }, balance_type: 'CLBD', reference_date: '2026-10-01' },
        ],
        '2026-10-03',
      ),
    ).toEqual({ amount: 10040, asOf: '2026-10-01' })
    expect(closingBalance([], '2026-10-03')).toBeUndefined()
  })
})

describe('relevé CSV et API sur un même compte', () => {
  const op = (id: string, amount = -200, bookedOn = '2026-10-02') => ({ id, account: 'bourso', bookedOn, amount })

  it("écarte une opération de la banque qu'un relevé a déjà apportée, jamais l'inverse", () => {
    expect(withoutOtherSource([op('eb:1')], [op('b:csv-1')])).toEqual([])
    // Le relevé passe : c'est lui qui l'emporte (`duplicatePairs`).
    expect(withoutOtherSource([op('b:csv-2')], [op('eb:1')])).toHaveLength(1)
  })

  it('compte les occurrences : deux cafés le même jour restent deux', () => {
    const stored = [op('b:csv-1')]
    expect(withoutOtherSource([op('eb:1'), op('eb:2')], stored).map((t) => t.id)).toEqual(['eb:2'])
    // Au passage suivant, la seconde est connue et la première toujours écartée.
    expect(withoutOtherSource([op('eb:1'), op('eb:2')], [...stored, op('eb:2')]).map((t) => t.id)).toEqual(['eb:2'])
  })

  it("laisse passer ce qui n'a pas d'équivalent", () => {
    expect(withoutOtherSource([op('eb:1', -300)], [op('b:csv-1')])).toHaveLength(1)
    expect(withoutOtherSource([op('eb:1', -200, '2026-10-03')], [op('b:csv-1')])).toHaveLength(1)
  })

  it('apparie chaque opération de la banque doublée par un relevé, occurrence par occurrence', () => {
    expect(duplicatePairs([op('eb:1'), op('eb:2'), op('b:csv-1'), op('eb:3', -500), op('b:csv-2', -900)])).toEqual([
      { synced: 'eb:1', statement: 'b:csv-1' },
    ])
    expect(duplicatePairs([op('eb:1'), op('eb:2')])).toEqual([])
  })
})
