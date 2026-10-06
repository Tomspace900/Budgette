import { describe, expect, it } from 'vitest'
import { computeBase, computeMonth } from './budget'
import { BOURSO, CAISSE_EPARGNE, CAISSE_EPARGNE_FILE_NAME, LIVRET, TR } from './fixtures'
import { parseBankCsv } from './parsers'
import { nameWords, reconcile } from './reconcile'
import { type Settings, withAccountRules } from './settings'
import { TEST_SETTINGS } from './testSettings'

// Comptes d'un premier import : chacun est nouveau et garde l'identifiant que le relevé lui donne.
const BOURSO_ID = 'boursobank:00012345678'
const LIVRET_ID = 'boursobank:00087654321'
const CE_ID = 'caisseepargne:00011122233'
const ACCOUNTS = [BOURSO, LIVRET, TR].flatMap((csv) => parseBankCsv(csv).accounts)

describe('BoursoBank', () => {
  const parsed = parseBankCsv(BOURSO)

  it('lit le montant en colonne 6, au format français', () => {
    expect(parsed.bank).toBe('boursobank')
    expect(parsed.transactions).toHaveLength(8)
    expect(parsed.transactions.at(-1)).toMatchObject({ amount: 250000, isSalary: true, budgetMonth: '2026-03' })
    expect(parsed.closingBalances[BOURSO_ID]).toBe(149040)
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
    expect(livret.accounts).toEqual([
      { id: LIVRET_ID, bank: 'boursobank', type: 'savings', name: 'LIVRET A', number: '00087654321' },
    ])
    expect(livret.closingBalances[LIVRET_ID]).toBe(525000)
    expect(parsed.accounts).toMatchObject([{ id: BOURSO_ID, type: 'current', name: 'Perso' }])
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
    expect(parsed.accounts.map((a) => [a.id, a.type]).sort()).toEqual([['pea', 'investment'], ['tr', 'current']])
    const kinds = Object.fromEntries(parsed.transactions.map((t) => [t.id, t.kind]))
    expect(kinds).toEqual({ 'tr:i1': 'interest', 'tr:t1': 'transfer', 'tr:t2': 'transfer', 'tr:t3': 'transfer', 'tr:b1': 'trade', 'tr:c1': 'card', 'tr:c2': 'card' })
    expect(parsed.transactions.find((t) => t.id === 'tr:c1')).toMatchObject({ amount: -4230, mcc: '5411', label: 'SUPER MARCHE' })
    expect(parsed.transactions.find((t) => t.id === 'tr:b1')).toMatchObject({ account: 'pea', amount: -28050 })
  })
})

describe("Caisse d'Épargne", () => {
  const parsed = parseBankCsv(CAISSE_EPARGNE, CAISSE_EPARGNE_FILE_NAME)
  const byLabel = (label: string) => parsed.transactions.find((t) => t.label === label)!

  it('lit débit et crédit, dates françaises, numéro de compte tiré du nom du fichier', () => {
    expect(parsed).toMatchObject({ bank: 'caisseepargne', accounts: [{ id: CE_ID, type: 'current', number: '00011122233' }], from: '2026-03-02', to: '2026-03-09', closingBalances: {} })
    expect(parsed.transactions.map((t) => t.amount)).toEqual([-2450, 1200, -1530, -800, 800])
    expect(parsed.transactions.every((t) => t.accountNumber === '00011122233')).toBe(true)
    expect(parseBankCsv(CAISSE_EPARGNE).transactions[0]).toMatchObject({ account: 'ce', accountNumber: undefined })
  })

  it("date une carte du jour d'achat et nettoie les libellés", () => {
    expect(byLabel('LA PETITE TABLE')).toMatchObject({
      kind: 'card',
      bookedOn: '2026-03-09',
      date: '2026-03-07',
      rawLabel: 'CB PETITE TABLE FACT 070326',
      bankParentCategory: 'Alimentation',
      bankCategory: 'Restaurant',
      bankType: 'Carte bancaire',
    })
    expect(byLabel('ASSURANCE EXEMPLE')).toMatchObject({ kind: 'directDebit', note: undefined })
    expect(byLabel('COTISATIONS BANCAIRES').kind).toBe('other')
  })

  it('garde le motif du virement reçu, sans tiret ni répétition, et oublie « A categoriser »', () => {
    expect(byLabel('M MARTIN LEA')).toMatchObject({
      kind: 'transfer',
      note: 'Remb. cine',
      bankCategory: undefined,
      bankParentCategory: undefined,
    })
  })

  it('garde deux opérations identiques distinctes, quel que soit le nom du fichier', () => {
    const twice = parseBankCsv(`${CAISSE_EPARGNE}\n${CAISSE_EPARGNE.split('\n')[1]}`)
    const ids = twice.transactions.map((t) => t.id)
    expect(new Set(ids).size).toBe(6)
    expect(parsed.transactions.map((t) => t.id)).toEqual(ids.slice(0, 5))
  })

  it('refuse une ligne sans montant ou avec deux', () => {
    const header = CAISSE_EPARGNE.split('\n')[0]
    expect(() => parseBankCsv(`${header}\n02/03/2026;X;X;;;Frais bancaires;;;;;02/03/2026;02/03/2026;0`)).toThrow('ligne 2')
    expect(() => parseBankCsv(`${header}\n02/03/2026;X;X;;;Frais bancaires;;;-1,00;+1,00;02/03/2026;02/03/2026;0`)).toThrow('ligne 2')
  })
})

describe('Trade Republic, export où la description est générique', () => {
  it("prend l'enseigne dans le nom", () => {
    const row =
      '"2026-03-08T12:00:00Z","2026-03-08","DEFAULT","CASH","CARD_TRANSACTION","","PAINS EXEMPLE   4784835","","","","-3.900000","","","EUR","","","","TR Card Transaction","c3","","","","5462"'
    const card = parseBankCsv(`${TR}\n${row}`).transactions.find((t) => t.id === 'tr:c3')!
    expect(card.label).toBe('PAINS EXEMPLE')
  })
})

describe("rapprochement Caisse d'Épargne", () => {
  const header = CAISSE_EPARGNE.split('\n')[0]
  const ce = parseBankCsv(
    [
      header,
      '11/03/2026;M DUPONT CAMILLE;VIR SEPA DUPONT CAMILLE;;Virement depuis CE-;Virement recu;;;;+150,00;11/03/2026;11/03/2026;0',
      '12/03/2026;M DUPONT CAMILLE;VIR SEPA DUPONT CAMILLE;;;Virement emis;;;-60,00;;12/03/2026;12/03/2026;0',
      '14/03/2026;M MARTIN LEA;VIR INST MARTIN LEA;;Resto-;Virement recu;;;;+20,00;14/03/2026;14/03/2026;0',
    ].join('\n'),
    CAISSE_EPARGNE_FILE_NAME,
  ).transactions
  const bourso = parseBankCsv(
    BOURSO.replace(
      /^(.*\n)/,
      `$1${[
        '2026-03-10;2026-03-10;"VIR SEPA DUPONT Camille";"Vir Sepa Dupont Camille";"Virements émis";"Virements émis";"-150,00";;00012345678;Perso;1490.40;Non',
        '2026-03-13;2026-03-13;"VIR SEPA DUPONT CAMILLE";"Vir Sepa Dupont Camille";"Virements reçus";"Virements reçus";"60,00";;00012345678;Perso;1490.40;Non',
        '2026-03-13;2026-03-13;"VIR SEPA BERNARD Paul";"Vir Sepa Bernard Paul";"Virements émis";"Virements émis";"-20,00";;00012345678;Perso;1490.40;Non',
      ].join('\n')}\n`,
    ),
  ).transactions
  const statements = [...bourso, ...ce, ...parseBankCsv(TR).transactions]
  const all = reconcile(statements, ['Camille Dupont'])
  const find = (list: typeof all, account: string, amount: number) => list.find((t) => t.account === account && t.amount === amount)!

  it("apparie les virements à mon nom entre BoursoBank et la Caisse d'Épargne, dans les deux sens", () => {
    expect(find(all, BOURSO_ID, -15000)).toMatchObject({ flow: 'internal', pairedWith: find(all, CE_ID, 15000).id })
    expect(find(all, CE_ID, 15000)).toMatchObject({ flow: 'internal', pairedWith: find(all, BOURSO_ID, -15000).id })
    expect(find(all, CE_ID, -6000)).toMatchObject({ flow: 'internal', pairedWith: find(all, BOURSO_ID, 6000).id })
    expect(find(all, BOURSO_ID, 6000).flow).toBe('internal')
  })

  it("n'apparie pas deux virements à des tiers du même montant", () => {
    expect(find(all, BOURSO_ID, -2000).flow).toBe('external')
    expect(find(all, CE_ID, 2000).flow).toBe('external')
  })

  it('un virement à mon nom est interne, même sans miroir au centime près', () => {
    const alone = reconcile(ce, ['Camille Dupont'])
    expect(find(alone, CE_ID, 15000).flow).toBe('internal')
    expect(find(alone, CE_ID, 15000).pairedWith).toBeUndefined()
    const off = reconcile([...bourso.map((t) => (t.amount === -15000 ? { ...t, amount: -15100 } : t)), ...ce], ['Camille Dupont'])
    expect(find(off, CE_ID, 15000)).toMatchObject({ flow: 'internal' })
    expect(find(off, BOURSO_ID, -15100).flow).toBe('internal')
    expect(off.some((t) => t.flow === 'self')).toBe(false)
  })

  it('apparie un « Mouvement interne » Bourso avec son arrivée à la Caisse d\'Épargne', () => {
    const toCe = parseBankCsv(
      BOURSO.replace(
        /^(.*\n)/,
        '$1"2026-03-05";"2026-03-05";"VIR Virement vers CE";"Vir Virement Vers Ce";"Mouvements internes débiteurs";"Mouvements internes débiteurs";"-42,00";;00012345678;Perso;1490.40;Non\n',
      ),
    ).transactions
    const arrival = parseBankCsv(
      `${header}\n06/03/2026;M DUPONT CAMILLE;VIR SEPA DUPONT CAMILLE;;;Virement recu;;;;+42,00;06/03/2026;06/03/2026;0`,
    ).transactions
    const list = reconcile([...toCe, ...arrival])
    expect(find(list, 'ce', 4200)).toMatchObject({ flow: 'internal', pairedWith: find(list, BOURSO_ID, -4200).id })
  })

  it('sans mes noms, ces virements restent externes', () => {
    const anonymous = reconcile(statements)
    expect(find(anonymous, BOURSO_ID, -15000)).toMatchObject({ flow: 'external' })
    expect(find(anonymous, CE_ID, 15000).pairedWith).toBeUndefined()
  })

  it("Trade Republic se rapproche par l'IBAN, avec ou sans mes noms", () => {
    for (const list of [all, reconcile(statements)]) {
      expect(find(list, BOURSO_ID, -30000)).toMatchObject({ flow: 'internal', pairedWith: 'tr:t1' })
      expect(find(list, 'tr', 30000)).toMatchObject({ flow: 'internal', pairedWith: find(list, BOURSO_ID, -30000).id })
    }
  })

  it("reconnaît un virement reçu chez Trade Republic depuis mon IBAN Caisse d'Épargne", () => {
    const inbound = parseBankCsv(
      `${TR.split('\n')[0]}\n"2026-03-12T09:00:00Z","2026-03-12","DEFAULT","CASH","TRANSFER_INBOUND","","M DUPONT CAMILLE","","","","60.000000","","","EUR","","","","Incoming transfer","t9","M DUPONT CAMILLE","FR7611315000010001112223399","",""`,
    ).transactions
    const withTr = reconcile([...ce, ...inbound])
    expect(withTr.find((t) => t.id === 'tr:t9')).toMatchObject({ flow: 'internal' })
    expect(withTr.find((t) => t.account === CE_ID && t.amount === -6000)).toMatchObject({ flow: 'internal', pairedWith: 'tr:t9' })
  })
})

describe('mes noms', () => {
  it('se reconnaissent sans casse, accents, civilité ni ordre', () => {
    expect(nameWords('M. Camille DUPONT')).toEqual(['camille', 'dupont'])
    expect(nameWords('MME DUPONT-LÉA Camille')).toEqual(['dupont', 'lea', 'camille'])
  })
})

describe('rapprochement et budget', () => {
  const all = reconcile([BOURSO, LIVRET, TR].flatMap((csv) => parseBankCsv(csv).transactions), [], ACCOUNTS)
  const find = (predicate: (t: (typeof all)[number]) => boolean) => all.find(predicate)!

  it('apparie le virement vers Trade Republic', () => {
    const out = find((t) => t.account === BOURSO_ID && t.amount === -30000)
    expect(out).toMatchObject({ flow: 'internal', pairedWith: 'tr:t1' })
    expect(find((t) => t.id === 'tr:t1')).toMatchObject({ flow: 'internal', pairedWith: out.id })
  })

  it('apparie le Livret A au compte courant', () => {
    const livret = find((t) => t.account === LIVRET_ID)
    expect(find((t) => t.id === livret.pairedWith)).toMatchObject({ account: BOURSO_ID, amount: -25000, flow: 'internal' })
  })

  it('calcule le mois : dépenses prévues, budget quotidien, coussin, DCA', () => {
    const settings: Settings = {
      ...TEST_SETTINGS,
      accounts: ACCOUNTS,
      rules: [
        { id: 'u-paie', categoryId: 'salary', contains: 'ACME' },
        { id: 'u-rent', categoryId: 'housing', plannedId: 'rent', contains: 'MARTIN IMMOBILIER' },
        { id: 'u-super', categoryId: 'daily', contains: 'SUPER MARCHE' },
        { id: 'u-paul', categoryId: 'daily', contains: 'BOULANGERIE' },
        ...withAccountRules(TEST_SETTINGS, ACCOUNTS)!.rules,
      ],
      targetHistory: [
        {
          from: '2026-01',
          targets: { salary: 250000, envelope: 40000, envelopeGroceries: 25000, dca: 30000, livretProvision: 25000, planned: { rent: 80000, telecom: 3000 } },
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
    // Le budget quotidien suit les catégories, quel que soit le compte : la boulangerie payée
    // sur BoursoBank compte dans les courses comme le supermarché payé avec Trade Republic.
    expect(b.envelope).toMatchObject({ spent: 4230 + 1800 + 640, left: 40000 - 6670 })
    expect(b.envelope.parts.map((p) => p.actual)).toEqual([4230 + 640, 1800])
    // Une dépense exceptionnelle en sort, quel que soit le compte.
    const bistrot = find((t) => t.label === 'LE BISTROT')
    expect(computeMonth(all, '2026-03', settings, new Set([bistrot.id])).envelope.parts.map((p) => p.actual)).toEqual([4870, 0])
    // Budget global : 2500 de salaire et 0,50 d'intérêts − 800 − 29,99 − 66,70 de budget quotidien,
    // quel que soit le compte, − l'épargne à sa cible (250 de livret, 300 de PEA). Les virements
    // entre comptes n'y changent rien.
    expect(b.cushion.target).toBe(250000 - 80000 - 3000 - 25000 - 40000 - 30000)
    expect(b.cushion.left).toBe(250000 + 50 - 80000 - 2999 - 6670 - 25000 - 30000)
    // Les dépenses prévues sont passées (Box et mobile à un centime près de sa cible) ; reste
    // chaque enveloppe du mois.
    expect(b.cushion.toCome).toEqual([
      { id: 'telecom', name: 'Box et mobile', amount: 1, kind: 'planned', started: true },
      { id: 'essential', name: 'Essentiel', amount: 25000 - 4870, kind: 'envelope', started: true },
      { id: 'pleasure', name: 'Plaisir', amount: 15000 - 1800, kind: 'envelope', started: true },
    ])
    expect(b.cushion.incomeToCome).toEqual([])
    expect(b.cushion.projected).toBe(b.cushion.left - (1 + 25000 - 4870 + 15000 - 1800))

    // Payer avec l'autre compte ne change rien au budget.
    const swapped = all.map((t) =>
      t.flow === 'internal' || t.isSalary || t.account === LIVRET_ID || t.account === 'pea'
        ? t
        : { ...t, account: t.account === BOURSO_ID ? 'tr' : BOURSO_ID },
    )
    const s = computeMonth(swapped, '2026-03', settings, new Set())
    expect(s.cushion.left).toBe(b.cushion.left)
    expect(s.lines).toEqual(b.lines.map((l) => ({ ...l, transactions: expect.any(Array) })))
    expect(s.envelope.parts.map((p) => p.actual)).toEqual(b.envelope.parts.map((p) => p.actual))
  })

  it('la marge cumulée ne compte que les mois précédents', () => {
    const settings: Settings = { ...TEST_SETTINGS, startMonth: '2026-02' }
    expect(computeMonth(all, '2026-02', settings, new Set()).cushion.cumulative).toBe(0)
    // Mars en cours n'y entre pas : son budget quotidien pas encore dépensé n'est pas un gain.
    expect(computeMonth(all, '2026-03', settings, new Set()).cushion.cumulative).toBe(
      computeBase(all, '2026-02', settings, new Set()).cushion.left,
    )
    expect(computeMonth(all, '2026-01', settings, new Set()).cushion.cumulative).toBeNull()
  })

  it('anticipe ce qui doit encore passer ce mois-ci', () => {
    const settings: Settings = {
      ...TEST_SETTINGS,
      targetHistory: [
        {
          from: '2026-01',
          targets: { salary: 250000, envelope: 40000, envelopeGroceries: 25000, dca: 30000, livretProvision: 25000, planned: { rent: 80000, gas: 6000 } },
        },
      ],
    }
    // Un mois sans aucune opération : tout reste à venir, salaire compris.
    const b = computeMonth(all, '2026-04', settings, new Set())
    expect(b.cushion.incomeToCome).toEqual([{ id: 'salary', name: 'Salaire', amount: 250000 }])
    expect(b.cushion.toCome.map((x) => [x.id, x.amount, x.started])).toEqual([
      ['rent', 80000, false],
      ['gas', 6000, false],
      ['essential', 25000, false],
      ['pleasure', 15000, false],
    ])
    // On retombe sur la marge prévue au budget.
    expect(b.cushion.projected).toBe(b.cushion.target)
  })

  it('une dépense exceptionnelle garde sa catégorie mais sort du budget du mois', () => {
    const orange = find((t) => t.label === 'Orange')
    const before = computeMonth(all, '2026-03', TEST_SETTINGS, new Set())
    const after = computeMonth(all, '2026-03', TEST_SETTINGS, new Set([orange.id]))
    const telecom = (b: typeof before) => b.lines.find((l) => l.id === 'telecom')!
    const subscriptions = (b: typeof before) => b.categories.find((c) => c.id === 'subscriptions')!

    expect(telecom(before).actual).toBe(2999)
    expect(telecom(after).actual).toBe(0)
    expect(after.cushion.left - before.cushion.left).toBe(2999)
    expect(after.smoothed.total).toBe(0)
    expect(after.exceptional.total).toBe(-2999)
    // Elle reste comptée dans sa catégorie, signalée à part.
    expect(subscriptions(after)).toMatchObject({ actual: 2999, exceptional: 2999 })
    expect(subscriptions(before)).toMatchObject({ actual: 2999, exceptional: 0 })
    expect(subscriptions(after).transactions).toContain(orange)
  })
})
