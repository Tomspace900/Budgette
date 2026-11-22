/// <reference types="vite/client" />
// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Transaction } from '../src/domain/types'
import { api, internal } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')

const tx = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: '2026-09-10',
  date: '2026-09-10',
  budgetMonth: '2026-09',
  amount: -2250,
  kind: 'card',
  flow: 'external',
  label: id,
  rawLabel: id,
  isSalary: false,
  ...over,
})

const file = (transactions: Transaction[], fileName = 'export.csv') => ({
  fileName,
  bank: 'boursobank' as const,
  accounts: ['bourso'],
  from: '2026-09-01',
  to: '2026-09-30',
  closingBalances: [],
  transactions,
})

/** Le propriétaire, un second compte, et trois opérations dont deux classées. */
async function setup() {
  const t = convexTest(schema, modules)
  const [ownerId, otherId] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'moi@example.com' }),
    await ctx.db.insert('users', { email: 'autre@example.com' }),
  ])
  const owner = t.withIdentity({ subject: `${ownerId}|session` })
  await owner.mutation(
    api.ledger.importFile,
    file([
      tx('cafe', { label: 'Café Dupont', rawLabel: 'CARTE SUMUP *CAFE DUPONT' }),
      tx('kiosque', { label: 'KIOSQUE MARTIN', rawLabel: 'CARTE KIOSQUE MARTIN' }),
      tx('retrait', { label: 'Retrait PARIS', rawLabel: 'RETRAIT DAB 09/09/26 PARIS', kind: 'withdrawal' }),
    ]),
  )
  // Le retrait reste à classer : il sera nommé par le classement, pas ici.
  await owner.mutation(api.annotations.assign, { txId: 'cafe', categoryId: 'outings' })
  await owner.mutation(api.annotations.assign, { txId: 'kiosque', categoryId: 'shopping' })
  return { t, owner, ownerId, other: t.withIdentity({ subject: `${otherId}|session` }) }
}

/** Faux Gemini : enregistre les demandes et répond, dans l'ordre, ce que le test prévoit. */
function stubGemini(...replies: unknown[][]) {
  const prompts: string[] = []
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(init!.body as string)
    prompts.push(body.contents[0].parts[0].text)
    const text = JSON.stringify(replies.shift() ?? [])
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }))
  })
  return prompts
}

const annotations = (t: ReturnType<typeof convexTest>) =>
  t.run(async (ctx) =>
    (await ctx.db.query('annotations').collect())
      .map(({ txId, label, description, named }) => ({ txId, label, description, named }))
      .sort((a, b) => a.txId.localeCompare(b.txId)),
  )

beforeEach(() => vi.stubEnv('GEMINI_API_KEY', 'cle-serveur'))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('nommage de fond', () => {
  it('nomme les opérations classées, marque celles regardées, et ne les redemande plus', async () => {
    const { t, owner } = await setup()
    const prompts = stubGemini([
      { ref: 'o0', nom: 'Café Dupont', description: '' },
      { ref: 'o1', nom: 'Kiosque Martin', description: 'marchand de journaux' },
    ])
    await t.action(internal.naming.autoName, {})
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain('"libelle":"Café Dupont"')
    expect(prompts[0]).not.toContain('Retrait PARIS')
    // Le café, déjà lisible et sans description, est marqué quand même.
    expect(await annotations(t)).toEqual([
      { txId: 'cafe', label: undefined, description: undefined, named: true },
      { txId: 'kiosque', label: 'Kiosque Martin', description: 'marchand de journaux', named: true },
    ])
    const logs = await owner.query(api.aiLogs.list, {})
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ kind: 'naming', provider: 'gemini', status: 'ok' })
    await t.action(internal.naming.autoName, {})
    expect(prompts).toHaveLength(1)
  })

  it('redemande une fois les opérations oubliées', async () => {
    const { t } = await setup()
    const prompts = stubGemini([{ ref: 'o0', nom: 'Café Dupont', description: 'café' }], [{ ref: 'o0', nom: 'Kiosque Martin', description: '' }])
    await t.action(internal.naming.autoName, {})
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('"libelle":"KIOSQUE MARTIN"')
    expect(prompts[1]).not.toContain('Café Dupont')
    expect((await annotations(t)).map((a) => [a.txId, a.label, a.named])).toEqual([
      ['cafe', undefined, true],
      ['kiosque', 'Kiosque Martin', true],
    ])
  })

  it('ne remplace pas un libellé posé à la main entre-temps', async () => {
    const { t, owner, ownerId } = await setup()
    await owner.mutation(api.annotations.name, { txId: 'kiosque', label: 'Mon kiosque' })
    await t.mutation(internal.annotations.applyNaming, {
      userId: ownerId,
      looked: ['kiosque'],
      items: [{ txId: 'kiosque', label: 'Kiosque Martin', description: 'marchand de journaux' }],
    })
    expect((await annotations(t)).find((a) => a.txId === 'kiosque')).toEqual({
      txId: 'kiosque',
      label: 'Mon kiosque',
      description: 'marchand de journaux',
      named: true,
    })
  })

  it("sans clé ou sans réponse, ne marque rien : tout sera repris", async () => {
    const { t, owner } = await setup()
    vi.stubEnv('GEMINI_API_KEY', '')
    const prompts = stubGemini()
    await t.action(internal.naming.autoName, {})
    expect(prompts).toEqual([])
    vi.stubEnv('GEMINI_API_KEY', 'cle-serveur')
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }))
    await t.action(internal.naming.autoName, {})
    expect((await annotations(t)).every((a) => !a.named)).toBe(true)
    const logs = await owner.query(api.aiLogs.list, {})
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ kind: 'naming', provider: 'gemini', status: 'error' })
  })

  it('se programme après un import, une seule fois tant qu’il attend', async () => {
    const { t, owner } = await setup()
    const scheduled = () =>
      t.run(async (ctx) =>
        (await ctx.db.system.query('_scheduled_functions').collect()).filter(
          (f) => f.name.includes('autoName') && f.state.kind === 'pending',
        ),
      )
    expect(await scheduled()).toHaveLength(1)
    await owner.mutation(api.ledger.importFile, file([tx('autre')], 'export2.csv'))
    await owner.mutation(api.naming.request, {})
    expect(await scheduled()).toHaveLength(1)
  })

  it('ignore les enseignes déjà reconnues par le catalogue intégré', async () => {
    const { t, owner } = await setup()
    await owner.mutation(
      api.ledger.importFile,
      file([tx('crf', { label: 'CARREFOUR MARKET PARIS', rawLabel: 'CARTE 10/09/26 CARREFOUR MARKET PARIS' })], 'crf.csv'),
    )
    const prompts = stubGemini([
      { ref: 'o0', nom: 'Café Dupont', description: '' },
      { ref: 'o1', nom: 'Kiosque Martin', description: 'marchand de journaux' },
    ])
    await t.action(internal.naming.autoName, {})
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).not.toContain('CARREFOUR')
  })

  it('refuse un autre compte', async () => {
    const { other } = await setup()
    await expect(other.mutation(api.naming.request, {})).rejects.toThrow('Accès refusé')
  })
})
