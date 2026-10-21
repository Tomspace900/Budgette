// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, internal } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')

const base64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const fromBase64url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

/** Réponses fictives de l'API, au format d'Enable Banking. */
function fakeApi(calls: { method: string; path: string; body?: unknown; authorization: string }[]) {
  return async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const path = `${url.pathname}${url.search}`
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method: init?.method ?? 'GET', path, body, authorization: new Headers(init?.headers).get('Authorization') ?? '' })
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
    if (url.pathname === '/application') return json({ redirect_urls: ['https://budgette.example/reglages/donnees/'] })
    if (url.pathname === '/auth') return json({ url: 'https://banque.example/auth' })
    if (url.pathname === '/aspsps') return json({ aspsps: [{ name: 'Boursorama', country: 'FR', maximum_consent_validity: 15_552_000 }] })
    if (url.pathname === '/sessions') {
      return json({
        session_id: 'sess-1',
        access: { valid_until: '2026-10-21T10:00:00Z' },
        accounts: [
          { uid: 'u1', account_id: { iban: 'FR7630004000010001234567890' }, name: 'M DUPONT', cash_account_type: 'CACC' },
          { uid: 'u2', name: 'Carte Visa', cash_account_type: 'CARD', identification_hash: 'h' },
        ],
      })
    }
    if (url.pathname === '/accounts/u1/balances') {
      return json({ balances: [{ balance_amount: { currency: 'EUR', amount: '100.40' }, balance_type: 'CLBD', reference_date: '2026-10-19' }] })
    }
    if (url.pathname === '/accounts/u1/transactions') {
      return json({
        transactions: [
          {
            entry_reference: 'ref-1',
            transaction_amount: { currency: 'EUR', amount: '12.50' },
            credit_debit_indicator: 'DBIT',
            status: 'BOOK',
            booking_date: '2026-10-02',
            remittance_information: ['CARTE 30/09/26 MONOPRIX CB*1234'],
          },
          {
            transaction_amount: { currency: 'EUR', amount: '4.00' },
            credit_debit_indicator: 'DBIT',
            status: 'PDNG',
            booking_date: '2026-10-19',
            remittance_information: ['CARTE 18/10/26 BOULANGERIE'],
          },
        ],
      })
    }
    // La carte : refusée, pour vérifier qu'un compte en échec n'empêche pas les autres.
    return new Response(JSON.stringify({ message: 'Not allowed' }), { status: 400 })
  }
}

async function setup() {
  const t = convexTest(schema, modules)
  const [ownerId, otherId] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'moi@example.com' }),
    await ctx.db.insert('users', { email: 'autre@example.com' }),
  ])
  return {
    t,
    owner: t.withIdentity({ subject: `${ownerId}|session` }),
    other: t.withIdentity({ subject: `${otherId}|session` }),
  }
}

describe('banque reliée, lecture seule', () => {
  let publicKey: CryptoKey
  const calls: Parameters<typeof fakeApi>[0] = []

  beforeEach(async () => {
    const pair = (await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair
    publicKey = pair.publicKey
    const pem = `-----BEGIN PRIVATE KEY-----\\n${base64(await crypto.subtle.exportKey('pkcs8', pair.privateKey))}\\n-----END PRIVATE KEY-----`
    vi.stubEnv('ENABLE_BANKING_APP_ID', 'app-123')
    vi.stubEnv('ENABLE_BANKING_PRIVATE_KEY', pem)
    vi.stubEnv('SITE_URL', 'https://budgette.example')
    calls.length = 0
    vi.stubGlobal('fetch', vi.fn(fakeApi(calls)))
    // Jour fixe : la session fictive vaut jusqu'au 21/10 à 10 h.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-21T09:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("dit si l'application est configurée, au seul propriétaire", async () => {
    const { owner, other } = await setup()
    expect(await owner.query(api.banks.status, {})).toEqual({
      configured: true,
      links: [],
    })
    await expect(other.query(api.banks.status, {})).rejects.toThrow()
    vi.stubEnv('ENABLE_BANKING_PRIVATE_KEY', '')
    expect((await owner.query(api.banks.status, {})).configured).toBe(false)
  })

  it('signe chaque appel avec la clé de l’application', async () => {
    const { owner } = await setup()
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    const [header, payload, signature] = calls[0].authorization.replace('Bearer ', '').split('.')
    expect(JSON.parse(new TextDecoder().decode(fromBase64url(header)))).toMatchObject({ alg: 'RS256', kid: 'app-123' })
    expect(JSON.parse(new TextDecoder().decode(fromBase64url(payload)))).toMatchObject({ aud: 'api.enablebanking.com' })
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      publicKey,
      fromBase64url(signature),
      new TextEncoder().encode(`${header}.${payload}`),
    )
    expect(valid).toBe(true)
  })

  it('relie la banque : garde la session et les numéros de ses comptes, sans rien lire', async () => {
    const { t, owner } = await setup()
    expect(await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })).toBe('https://banque.example/auth')
    const auth = calls.find((c) => c.path === '/auth')!.body as { state: string; redirect_url: string; access: { valid_until: string } }
    // L'adresse de retour est reprise telle que l'application la déclare.
    expect(auth.redirect_url).toBe('https://budgette.example/reglages/donnees/')
    // L'accès demandé est le plus long que la banque permet : 180 jours.
    expect(auth.access.valid_until).toBe('2027-04-19T09:00:00.000Z')

    expect(await owner.action(api.banks.complete, { code: 'code-1', state: auth.state })).toBeNull()
    // Aucune lecture de compte : la limite de la banque est gardée pour les synchronisations.
    expect(calls.some((c) => c.path.startsWith('/accounts/'))).toBe(false)

    // Seule la session est gardée, avec les numéros de ses comptes ; l'autorisation est repartie.
    const tables = await t.run(async (ctx) => ({
      transactions: await ctx.db.query('transactions').collect(),
      bankLinks: await ctx.db.query('bankLinks').collect(),
      bankAuths: await ctx.db.query('bankAuths').collect(),
    }))
    expect(tables).toMatchObject({
      transactions: [],
      bankLinks: [{ sessionId: 'sess-1', bank: 'boursobank', accounts: [{ uid: 'u1', number: '00012345678', card: false }, { uid: 'u2', card: true }] }],
      bankAuths: [],
    })

    // Une autorisation ne sert qu'une fois.
    await expect(owner.action(api.banks.complete, { code: 'code-1', state: auth.state })).rejects.toThrow(/plus valable/)
  })

  it("refuse l'autorisation commencée par un autre", async () => {
    const { owner, other } = await setup()
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    const { state } = calls.find((c) => c.path === '/auth')!.body as { state: string }
    await expect(other.action(api.banks.complete, { code: 'c', state })).rejects.toThrow()
  })

  async function linked() {
    const ctx = await setup()
    await ctx.t.run(async (db) => {
      const userId = (await db.db.query('users').first())!._id
      await db.db.insert('settings', {
        userId,
        startMonth: '2026-01',
        livretFloor: 0,
        tranches: { amount: 0, months: [] },
        categories: [],
        planned: [],
        rules: [],
        targetHistory: [],
        projection: { annualRate: 0, years: 1, peaValue: null },
        accounts: [
          { id: 'perso', bank: 'boursobank', type: 'current', name: 'Perso', number: '000 1234 5678' },
          { id: 'livret', bank: 'boursobank', type: 'savings', name: 'Livret', number: '00099999999' },
        ],
      })
      // Relevé CSV déjà importé, le jour de l'opération que la banque renvoie aussi.
      await db.db.insert('transactions', {
        userId,
        txId: 'bourso:2026-10-02:-1250:CARTE MONOPRIX',
        account: 'perso',
        bookedOn: '2026-10-02',
        date: '2026-09-30',
        budgetMonth: '2026-09',
        amount: -1250,
        kind: 'card',
        flow: 'external',
        label: 'MONOPRIX',
        rawLabel: 'CARTE MONOPRIX',
        isSalary: false,
        accountNumber: '00012345678',
      })
    })
    await ctx.owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    const { state } = calls.find((c) => c.path === '/auth')!.body as { state: string }
    await ctx.owner.action(api.banks.complete, { code: 'code-1', state })
    return ctx
  }

  it('bascule au jour du dernier relevé : ce jour vient de la banque, rien n’est retiré', async () => {
    const { t, owner } = await linked()
    await expect(owner.action(api.banks.sync, { account: 'perso' })).rejects.toThrow(/bascule/)
    await expect(owner.mutation(api.banks.switchToBank, { account: 'livret' })).rejects.toThrow(/connecteur/)

    // Le relevé s'arrête le 2 : la banque donne ce jour entier, le relevé reste en base sans compter.
    expect(await owner.mutation(api.banks.switchToBank, { account: 'perso' })).toBe('2026-10-02')
    expect(await owner.action(api.banks.sync, { account: 'perso' })).toEqual({ added: 1, read: 1 })
    expect(calls.at(-2)!.path).toContain('date_from=2026-10-02')
    expect((await owner.query(api.ledger.transactions, {})).map((tx) => tx.id)).toEqual(['eb:boursobank:00012345678:ref-1'])
    expect(await t.run((ctx) => ctx.db.query('transactions').collect())).toHaveLength(2)
    expect((await owner.query(api.ledger.meta, {})).balances).toEqual([{ account: 'perso', amount: 10040, asOf: '2026-10-19' }])

    // Une bascule faite ne bouge plus ; une nouvelle lecture attend une heure, puis ne double rien.
    expect(await owner.mutation(api.banks.switchToBank, { account: 'perso' })).toBe('2026-10-02')
    const reads = calls.length
    await expect(owner.action(api.banks.sync, { account: 'perso' })).rejects.toThrow(/avant 12:00 : déjà mis à jour/)
    expect(calls.length).toBe(reads)
    await t.run(async (ctx) => {
      const link = (await ctx.db.query('bankLinks').first())!
      await ctx.db.patch(link._id, { validUntil: '2026-10-22T00:00:00Z' })
    })
    vi.setSystemTime(new Date('2026-10-21T10:00:00Z'))
    expect(await owner.action(api.banks.sync, { account: 'perso' })).toEqual({ added: 0, read: 1 })
    const { links } = await owner.query(api.banks.status, {})
    expect(links[0].accounts[0]).toMatchObject({ number: '00012345678', syncedAt: expect.any(String), reads: ['2026-10-21T09:00:00.000Z', '2026-10-21T10:00:00.000Z'] })
    expect(links[0].accounts[0].error).toBeUndefined()
  })

  it('refuse de basculer quand la banque ne remonte pas jusqu’au dernier relevé', async () => {
    const { t, owner } = await linked()
    vi.setSystemTime(new Date('2027-03-01T09:00:00Z'))
    await t.run(async (ctx) => {
      const link = (await ctx.db.query('bankLinks').first())!
      await ctx.db.patch(link._id, { validUntil: '2027-03-02T00:00:00Z' })
    })
    await expect(owner.mutation(api.banks.switchToBank, { account: 'perso' })).rejects.toThrow(/plus récent/)
  })

  it('refuse un compte dont la banque ne connaît pas le numéro', async () => {
    const { t, owner } = await linked()
    await t.run(async (ctx) => {
      const doc = (await ctx.db.query('settings').first())!
      await ctx.db.patch(doc._id, { accounts: doc.accounts!.map((a) => (a.id === 'perso' ? { ...a, number: '00011111111' } : a)) })
    })
    await expect(owner.mutation(api.banks.switchToBank, { account: 'perso' })).rejects.toThrow(/00011111111/)
  })

  it('un nouvel accès à la banque garde les lectures de chaque compte', async () => {
    const { owner } = await linked()
    await owner.mutation(api.banks.switchToBank, { account: 'perso' })
    await owner.action(api.banks.sync, { account: 'perso' })
    calls.length = 0
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    const { state } = calls.find((c) => c.path === '/auth')!.body as { state: string }
    await owner.action(api.banks.complete, { code: 'code-2', state })
    const { links } = await owner.query(api.banks.status, {})
    expect(links).toHaveLength(1)
    expect(links[0].accounts[0]).toMatchObject({ reads: ['2026-10-21T09:00:00.000Z'], syncedAt: expect.any(String) })
    await expect(owner.action(api.banks.sync, { account: 'perso' })).rejects.toThrow(/moins d’une heure/)
  })

  it('lit chaque jour les comptes basculés, dans la limite des lectures', async () => {
    const { t, owner } = await linked()
    // Rien de basculé : rien n'est lu.
    await t.action(internal.banks.syncDaily, {})
    expect(calls.some((c) => c.path.startsWith('/accounts/'))).toBe(false)

    await owner.mutation(api.banks.switchToBank, { account: 'perso' })
    await t.action(internal.banks.syncDaily, {})
    expect((await owner.query(api.ledger.transactions, {})).map((tx) => tx.id)).toEqual(['eb:boursobank:00012345678:ref-1'])
    // La lecture du jour compte parmi les quatre : une lecture à la main attend l'heure suivante.
    await expect(owner.action(api.banks.sync, { account: 'perso' })).rejects.toThrow(/moins d’une heure/)
    const reads = calls.length
    // Une seconde lecture trop proche est laissée, sans erreur notée sur le compte.
    await t.action(internal.banks.syncDaily, {})
    expect(calls.length).toBe(reads)
    const { links } = await owner.query(api.banks.status, {})
    expect(links[0]).toMatchObject({ name: 'Boursorama', country: 'FR' })
    expect(links[0].accounts[0]).toMatchObject({ reads: ['2026-10-21T09:00:00.000Z'] })
    expect(links[0].accounts[0].error).toBeUndefined()
  })
})
