import { describe, expect, it } from 'vitest'
import {
  accessState,
  accountNumberOf,
  closingBalance,
  consentUntil,
  type EbTransaction,
  readTransactions,
  sessionAccount,
  sessionAccounts,
  oneSourcePerAccount,
  readLimit,
  switchDate,
  syncStart,
  toTransactions,
} from './enableBanking'
import type { Transaction } from './types'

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
    expect(
      sessionAccount({ uid: 'u3', account_id: { iban: 'FR7630004000010001234567890' }, name: 'M DUPONT', cash_account_type: 'CACC' }, 'credit-agricole', 'Crédit Agricole'),
    ).toMatchObject({
      id: 'credit-agricole:00012345678',
      bank: 'credit-agricole',
      type: 'current',
      name: 'Crédit Agricole',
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

  it('montre les opérations en attente sans décaler les identifiants des autres', () => {
    const raw = [tx({ entry_reference: null, status: 'PDNG' }), tx({ entry_reference: null })]
    const [pending, booked] = readTransactions(raw, BOURSO)
    expect(pending?.amount).toBe(-1250)
    expect(booked?.id).toBe(toTransactions([raw[1]], BOURSO)[0].id)
    expect(readTransactions([tx({ booking_date: null, value_date: null, transaction_date: null })], BOURSO)).toEqual([undefined])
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

  it("écarte le numéro de carte masqué que l'API ajoute au motif Caisse d'Épargne", () => {
    const [t] = toTransactions(
      [tx({ remittance_information: ['CB EASYJET AIR KD4 FACT 030826                    344407******7'], booking_date: '2026-08-05' })],
      { account: 'ce', bank: 'caisseepargne' },
    )
    expect(t).toMatchObject({ kind: 'card', label: 'EASYJET AIR KD4', date: '2026-08-03', rawLabel: 'CB EASYJET AIR KD4 FACT 030826 344407******7' })
  })

  it('donne des identifiants stables, même sans référence de la banque', () => {
    const raw = [tx({ entry_reference: null }), tx({ entry_reference: null })]
    const ids = toTransactions(raw, BOURSO).map((t) => t.id)
    expect(new Set(ids).size).toBe(2)
    expect(toTransactions(raw, BOURSO).map((t) => t.id)).toEqual(ids)
  })

  it('classe une banque hors registre depuis les codes ISO 20022 avant le repli générique', () => {
    const target = { account: 'ca:1', bank: 'credit-agricole' }
    const cases: [EbTransaction['bank_transaction_code'], string, string][] = [
      [{ code: 'CCRD', sub_code: 'POSD' }, 'BOULANGERIE', 'card'],
      [{ code: 'CCRD', sub_code: 'POSC' }, 'REMBOURSEMENT', 'card'],
      [{ code: 'CCRD', sub_code: 'CWDL' }, 'DAB PARIS', 'withdrawal'],
      [{ code: 'IDDT', sub_code: 'PMDD' }, 'EDF', 'directDebit'],
      [{ code: 'RDDT' }, 'IMPOTS', 'directDebit'],
      [{ code: 'ICDT', sub_code: 'STDO' }, 'LOYER', 'transfer'],
      [{ code: 'RCDT', sub_code: 'SALA' }, 'PAIE OCTOBRE', 'transfer'],
      [{ code: 'PMNT-INTR' }, 'INTERETS LIVRET', 'interest'],
      [{ code: 'SECU' }, 'ETF WORLD', 'trade'],
    ]
    for (const [bank_transaction_code, label, expectedKind] of cases) {
      const [t] = toTransactions(
        [tx({ remittance_information: [label], bank_transaction_code })],
        target,
      )
      expect(t.kind).toBe(expectedKind)
      expect(t.label).toBe(label)
    }

    // Sans code ISO 20022, le repli lit le préfixe générique du libellé.
    const [fallbackCard] = toTransactions(
      [tx({ remittance_information: ['CARTE BOULANGERIE'], bank_transaction_code: null })],
      target,
    )
    expect(fallbackCard).toMatchObject({ kind: 'card', label: 'BOULANGERIE' })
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
    ).toEqual({ amount: 10040, asOf: '2026-10-01', balanceType: 'CLBD' })
    expect(closingBalance([], '2026-10-03')).toBeUndefined()
  })
})

describe('bascule des relevés à la banque', () => {
  const op = (id: string, bookedOn: string, over: Partial<Transaction> = {}): Transaction => ({
    id,
    account: 'perso',
    bookedOn,
    date: bookedOn,
    budgetMonth: bookedOn.slice(0, 7),
    amount: -200,
    kind: 'card',
    flow: 'external',
    label: id,
    rawLabel: id,
    isSalary: false,
    accountNumber: '00012345678',
    ...over,
  })

  it('bascule au jour du dernier relevé du compte, que la banque donne alors entier', () => {
    const all = [op('b:1', '2026-09-28'), op('b:2', '2026-09-30'), op('eb:x', '2026-10-05'), op('b:3', '2026-10-09', { account: 'autre' })]
    expect(switchDate('perso', all, '2026-10-21')).toBe('2026-09-30')
    // Sans relevé, tout l'historique de la banque.
    expect(switchDate('vide', all, '2026-10-21')).toBe('2026-07-24')
    // Un relevé trop ancien laisserait un trou.
    expect(() => switchDate('perso', [op('b:1', '2026-07-01')], '2026-10-21')).toThrow(/2026-07-01/)
  })

  it("lit depuis la bascule, puis depuis quelques jours avant la dernière opération reçue", () => {
    expect(syncStart('2026-10-01', undefined)).toBe('2026-10-01')
    expect(syncStart('2026-10-01', '2026-10-05')).toBe('2026-10-01')
    expect(syncStart('2026-10-01', '2026-11-20')).toBe('2026-11-10')
  })

  it('ne garde par compte que les relevés avant la date et la banque à partir d’elle', () => {
    const all = [
      op('b:avant', '2026-09-30'),
      op('b:apres', '2026-10-01'),
      op('eb:avant', '2026-09-30'),
      op('eb:apres', '2026-10-01'),
      op('b:livret', '2026-10-05', { account: 'livret' }),
      op('eb:orpheline', '2026-10-05', { account: 'livret' }),
    ]
    const accounts = [{ id: 'perso', syncFrom: '2026-10-01' }, { id: 'livret' }]
    expect(oneSourcePerAccount(all, accounts).map((t) => t.id)).toEqual(['b:avant', 'eb:apres', 'b:livret'])
  })
})

describe('limite des lectures', () => {
  const at = (iso: string) => Date.parse(iso)

  it("attend une heure après la lecture précédente", () => {
    expect(readLimit([], at('2026-10-21T10:00:00Z'))).toEqual({ recent: [] })
    expect(readLimit(['2026-10-21T09:30:00Z'], at('2026-10-21T10:00:00Z')).blockedUntil).toBe(at('2026-10-21T10:30:00Z'))
    expect(readLimit(['2026-10-21T09:00:00Z'], at('2026-10-21T10:00:00Z')).blockedUntil).toBeUndefined()
  })

  it('pas plus de quatre lectures sur 24 heures glissantes, les plus anciennes oubliées', () => {
    const four = ['2026-10-20T12:00:00Z', '2026-10-21T01:00:00Z', '2026-10-21T04:00:00Z', '2026-10-21T07:00:00Z']
    expect(readLimit(four, at('2026-10-21T10:00:00Z')).blockedUntil).toBe(at('2026-10-21T12:00:00Z'))
    const old = ['2026-10-19T08:00:00Z', ...four.slice(1)]
    expect(readLimit(old, at('2026-10-21T10:00:00Z'))).toEqual({ recent: four.slice(1) })
  })
})

describe("durée de l'accès", () => {
  const now = Date.parse('2026-10-21T10:00:00Z')

  it('demande le maximum de la banque, 180 jours au plus, 90 sans maximum connu', () => {
    expect(consentUntil(90 * 86_400, now)).toBe('2027-01-19T10:00:00.000Z')
    expect(consentUntil(365 * 86_400, now)).toBe('2027-04-19T10:00:00.000Z')
    expect(consentUntil(null, now)).toBe('2027-01-19T10:00:00.000Z')
  })

  it('signale un accès à moins de quatorze jours de sa fin', () => {
    expect(accessState('2026-11-21T10:00:00Z', now)).toBe('valid')
    expect(accessState('2026-11-01T10:00:00Z', now)).toBe('ending')
    expect(accessState('2026-10-21T10:00:00Z', now)).toBe('expired')
  })
})

describe('repli ISO 20022 avec adaptateur banque', () => {
  it('reconnaît un virement BoursoBank sans préfixe VIR grâce au code ISO 20022', () => {
    const [tx] = toTransactions(
      [
        {
          transaction_amount: { currency: 'EUR', amount: '250.00' },
          credit_debit_indicator: 'DBIT',
          booking_date: '2026-11-02',
          status: 'BOOK',
          remittance_information: ['Vacances'],
          bank_transaction_code: { code: 'PMNT', sub_code: 'ICDT' },
        },
      ],
      { account: 'perso', bank: 'boursobank' },
    )
    expect(tx.kind).toBe('transfer')
    expect(tx.label).toBe('Vacances')
  })

  it('extrait le nom de la contrepartie BoursoBank même avec une ligne Réf : SCT', () => {
    const [tx] = toTransactions(
      [
        {
          transaction_amount: { currency: 'EUR', amount: '250.00' },
          credit_debit_indicator: 'DBIT',
          booking_date: '2026-11-02',
          status: 'BOOK',
          remittance_information: ['VIR Vacances', 'M DUPONT CAMILLE', 'Réf : SCT40618202611020001'],
        },
      ],
      { account: 'perso', bank: 'boursobank' },
    )
    expect(tx.kind).toBe('transfer')
    expect(tx.counterpartyName).toBe('M DUPONT CAMILLE')
  })
})
