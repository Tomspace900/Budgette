import { describe, expect, it } from 'vitest'
import { computeBase, computeMonth } from './budget'
import { BOURSO, LIVRET, TR } from './fixtures'
import { parseBankCsv } from './parsers'
import { reconcile } from './reconcile'
import { DEFAULT_SETTINGS, type Settings } from './settings'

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

  it('calcule le mois : dépenses prévues, budget quotidien, coussin, DCA', () => {
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      rules: [
        { id: 'u-rent', categoryId: 'housing', plannedId: 'rent', contains: 'MARTIN IMMOBILIER' },
        { id: 'u-super', categoryId: 'daily', contains: 'SUPER MARCHE' },
        { id: 'u-paul', categoryId: 'daily', contains: 'BOULANGERIE' },
        ...DEFAULT_SETTINGS.rules,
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
    // Budget global : 2500 de salaire − 800 − 29,99 − 66,70 de budget quotidien, quel que soit le
    // compte, − l'épargne à sa cible (250 de livret, 300 de PEA). Les virements entre comptes n'y
    // changent rien.
    expect(b.cushion.target).toBe(250000 - 80000 - 3000 - 25000 - 40000 - 30000)
    expect(b.cushion.left).toBe(250000 - 80000 - 2999 - 6670 - 25000 - 30000)
    // Les dépenses prévues sont passées ; reste le budget quotidien du mois.
    expect(b.cushion.toCome).toEqual([{ id: 'envelope', name: 'Budget quotidien', amount: 40000 - 6670 }])
    expect(b.cushion.salaryToCome).toBe(0)
    expect(b.cushion.projected).toBe(b.cushion.left - (40000 - 6670))

    // Payer avec l'autre compte ne change rien au budget.
    const swapped = all.map((t) =>
      t.flow === 'internal' || t.isSalary || t.account === 'livretA' || t.account === 'pea'
        ? t
        : { ...t, account: t.account === 'bourso' ? ('tr' as const) : ('bourso' as const) },
    )
    const s = computeMonth(swapped, '2026-03', settings, new Set())
    expect(s.cushion.left).toBe(b.cushion.left)
    expect(s.lines).toEqual(b.lines.map((l) => ({ ...l, transactions: expect.any(Array) })))
    expect(s.envelope.parts.map((p) => p.actual)).toEqual(b.envelope.parts.map((p) => p.actual))
  })

  it('la marge cumulée ne compte que les mois précédents', () => {
    const settings: Settings = { ...DEFAULT_SETTINGS, startMonth: '2026-02' }
    expect(computeMonth(all, '2026-02', settings, new Set()).cushion.cumulative).toBe(0)
    // Mars en cours n'y entre pas : son budget quotidien pas encore dépensé n'est pas un gain.
    expect(computeMonth(all, '2026-03', settings, new Set()).cushion.cumulative).toBe(
      computeBase(all, '2026-02', settings, new Set()).cushion.left,
    )
    expect(computeMonth(all, '2026-01', settings, new Set()).cushion.cumulative).toBeNull()
  })

  it('anticipe ce qui doit encore passer ce mois-ci', () => {
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      targetHistory: [
        {
          from: '2026-01',
          targets: { salary: 250000, envelope: 40000, envelopeGroceries: 25000, dca: 30000, livretProvision: 25000, planned: { rent: 80000, gas: 6000 } },
        },
      ],
    }
    // Un mois sans aucune opération : tout reste à venir, salaire compris.
    const b = computeMonth(all, '2026-04', settings, new Set())
    expect(b.cushion.salaryToCome).toBe(250000)
    expect(b.cushion.toCome).toEqual([
      { id: 'rent', name: expect.any(String), amount: 80000 },
      { id: 'gas', name: expect.any(String), amount: 6000 },
      { id: 'envelope', name: 'Budget quotidien', amount: 40000 },
    ])
    // On retombe sur la marge prévue au budget.
    expect(b.cushion.projected).toBe(b.cushion.target)
  })

  it('une dépense exceptionnelle garde sa catégorie mais sort du budget du mois', () => {
    const orange = find((t) => t.label === 'Orange')
    const before = computeMonth(all, '2026-03', DEFAULT_SETTINGS, new Set())
    const after = computeMonth(all, '2026-03', DEFAULT_SETTINGS, new Set([orange.id]))
    const telecom = (b: typeof before) => b.lines.find((l) => l.id === 'telecom')!
    const subscriptions = (b: typeof before) => b.categories.find((c) => c.id === 'subscriptions')!

    expect(telecom(before).actual).toBe(2999)
    expect(telecom(after).actual).toBe(0)
    // Sortie du mois, elle pèse sur la marge pour 1/12 pendant douze mois.
    expect(after.cushion.left - before.cushion.left).toBe(2999 - 250)
    expect(after.cushion.smoothed.charge).toBe(250)
    expect(after.exceptional.total).toBe(-2999)
    // Elle reste comptée dans sa catégorie, signalée à part.
    expect(subscriptions(after)).toMatchObject({ actual: 2999, exceptional: 2999 })
    expect(subscriptions(before)).toMatchObject({ actual: 2999, exceptional: 0 })
    expect(subscriptions(after).transactions).toContain(orange)
  })
})
