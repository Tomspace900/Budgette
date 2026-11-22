// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, internal } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')

const base64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const fromBase64url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

const SESSION_ACCOUNTS = [
  { uid: 'u1', account_id: { iban: 'FR7630004000010001234567890' }, name: 'M DUPONT', cash_account_type: 'CACC' },
  { uid: 'u2', name: 'Carte Visa', cash_account_type: 'CARD', identification_hash: 'h' },
]

/** Réponses fictives de l'API, au format d'Enable Banking. Chaque session ouverte a son numéro. */
function fakeApi(calls: { method: string; path: string; body?: unknown; authorization: string }[], bank = { accounts: SESSION_ACCOUNTS }) {
  let sessions = 0
  return async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const path = `${url.pathname}${url.search}`
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method: init?.method ?? 'GET', path, body, authorization: new Headers(init?.headers).get('Authorization') ?? '' })
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
    if (url.pathname === '/application') return json({ redirect_urls: ['https://budgette.example/reglages/donnees/'] })
    if (url.pathname === '/auth') return json({ url: 'https://banque.example/auth' })
    if (url.pathname === '/aspsps') {
      const country = url.searchParams.get('country')
      if (country === 'DE') {
        return json({ aspsps: [{ name: 'N26 Bank', country: 'DE', maximum_consent_validity: 7_776_000 }] })
      }
      return json({
        aspsps: [
          { name: 'Boursorama', country: 'FR', maximum_consent_validity: 15_552_000 },
          { name: 'Crédit Agricole', country: 'FR', maximum_consent_validity: 7_776_000, beta: true },
        ],
      })
    }
    if (url.pathname === '/sessions') {
      return json({ session_id: `sess-${++sessions}`, access: { valid_until: '2026-10-21T10:00:00Z' }, accounts: bank.accounts })
    }
    if (url.pathname.startsWith('/sessions/') && init?.method === 'DELETE') return new Response('', { status: 200 })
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
    if (url.pathname === '/accounts/u-n26/balances') {
      return json({ balances: [{ balance_amount: { currency: 'EUR', amount: '250.00' }, balance_type: 'CLBD', reference_date: '2026-10-20' }] })
    }
    if (url.pathname === '/accounts/u-n26/transactions') {
      return json({
        transactions: [
          {
            entry_reference: 'n26-ref-1',
            transaction_amount: { currency: 'EUR', amount: '18.90' },
            credit_debit_indicator: 'DBIT',
            status: 'BOOK',
            booking_date: '2026-10-18',
            bank_transaction_code: { code: 'CCRD', sub_code: 'POSD' },
            remittance_information: ['BIO C BON'],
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
  const bank = { accounts: SESSION_ACCOUNTS }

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
    bank.accounts = SESSION_ACCOUNTS
    vi.stubGlobal('fetch', vi.fn(fakeApi(calls, bank)))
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

    expect(await owner.action(api.banks.complete, { code: 'code-1', state: auth.state })).toEqual({
      name: 'Boursorama',
      validUntil: '2026-10-21T10:00:00Z',
      missing: [],
    })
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
      await db.db.insert('accounts', {
        userId,
        accountId: 'perso',
        bank: 'boursobank',
        type: 'current',
        name: 'Perso',
        number: '000 1234 5678',
        autoRuleCreated: false,
      })
      await db.db.insert('accounts', {
        userId,
        accountId: 'livret',
        bank: 'boursobank',
        type: 'savings',
        name: 'Livret',
        number: '00099999999',
        autoRuleCreated: false,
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
        superseded: false,
        searchText: 'monoprix carte monoprix',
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
    expect((await owner.query(api.ledger.exportAll, {})).transactions.map((tx) => tx.id)).toEqual(['eb:boursobank:00012345678:ref-1'])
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
      const doc = (await ctx.db.query('accounts').collect()).find((a) => a.accountId === 'perso')!
      await ctx.db.patch(doc._id, { number: '00011111111' })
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
    expect((await owner.query(api.ledger.exportAll, {})).transactions.map((tx) => tx.id)).toEqual(['eb:boursobank:00012345678:ref-1'])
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

  async function authorize(owner: Awaited<ReturnType<typeof setup>>['owner'], account?: string) {
    calls.length = 0
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR', account })
    return (calls.find((c) => c.path === '/auth')!.body as { state: string }).state
  }

  it('connecte au retour le compte qui attendait la banque', async () => {
    const { owner } = await linked()
    const state = await authorize(owner, 'perso')
    expect(await owner.action(api.banks.complete, { code: 'code-2', state })).toEqual({
      name: 'Boursorama',
      validUntil: '2026-10-21T10:00:00Z',
      missing: [],
      connected: { account: 'perso', from: '2026-10-02', added: 1 },
    })
    // L'accès remplacé est rendu à la banque.
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/sessions/sess-1')).toBe(true)
  })

  it('dit pourquoi le compte attendu n’a pas été connecté, et garde l’accès', async () => {
    const { owner } = await linked()
    const state = await authorize(owner, 'livret')
    const result = await owner.action(api.banks.complete, { code: 'code-2', state })
    expect(result.connected).toEqual({ account: 'livret', error: expect.stringMatching(/connecteur/) })
    expect((await owner.query(api.banks.status, {})).links).toHaveLength(1)
  })

  it('un retour annulé oublie l’autorisation et ne touche pas à l’accès en cours', async () => {
    const { t, owner } = await linked()
    const state = await authorize(owner, 'perso')
    expect(await owner.mutation(api.banks.abandon, { state })).toEqual({ name: 'Boursorama', validUntil: '2026-10-21T10:00:00Z' })
    expect(await t.run((ctx) => ctx.db.query('bankAuths').collect())).toEqual([])
    expect((await owner.query(api.banks.status, {})).links[0].validUntil).toBe('2026-10-21T10:00:00Z')
    // Plus rien à reprendre : ni le compte, ni l'autorisation.
    await expect(owner.action(api.banks.complete, { code: 'code-2', state })).rejects.toThrow(/plus valable/)
    expect(await owner.mutation(api.banks.abandon, { state })).toBeNull()
  })

  it('refuse un renouvellement qui perd un compte connecté tant que l’accès précédent vaut', async () => {
    const { t, owner } = await linked()
    await owner.mutation(api.banks.switchToBank, { account: 'perso' })
    // La banque laisse décocher le compte courant : la nouvelle session n'a que la carte.
    bank.accounts = SESSION_ACCOUNTS.filter((a) => a.uid !== 'u1')
    let state = await authorize(owner)
    await expect(owner.action(api.banks.complete, { code: 'code-2', state })).rejects.toThrow(/« Perso ».*reste valable/)
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/sessions/sess-2')).toBe(true)
    expect((await owner.query(api.banks.status, {})).links[0].accounts.map((a) => a.number)).toContain('00012345678')

    // L'accès précédent fini, la nouvelle session vaut mieux que rien : gardée, avec le compte manquant.
    await t.run(async (ctx) => {
      const link = (await ctx.db.query('bankLinks').first())!
      await ctx.db.patch(link._id, { validUntil: '2026-10-21T08:00:00Z' })
    })
    state = await authorize(owner)
    expect((await owner.action(api.banks.complete, { code: 'code-3', state })).missing).toEqual(['Perso'])
  })

  const dropAccount = (t: Awaited<ReturnType<typeof setup>>['t'], id: string) =>
    t.run(async (ctx) => {
      const doc = (await ctx.db.query('accounts').collect()).find((a) => a.accountId === id)
      if (doc) await ctx.db.delete(doc._id)
    })

  it('supprime un compte : ses opérations, annotations, solde et relevés, puis rend l’accès', async () => {
    const { t, owner } = await linked()
    await owner.mutation(api.banks.switchToBank, { account: 'perso' })
    await owner.action(api.banks.sync, { account: 'perso' })
    await t.run(async (ctx) => {
      const userId = (await ctx.db.query('users').first())!._id
      await ctx.db.insert('annotations', { userId, txId: 'eb:boursobank:00012345678:ref-1', assignment: 'courses' })
      await ctx.db.insert('imports', { userId, fileName: 'a.csv', importedAt: '2026-10-01', bank: 'boursobank', accounts: ['perso', 'livret'], from: '2026-09-01', to: '2026-10-02', added: 1, duplicates: 0 })
    })
    await owner.mutation(api.ledger.removeAccount, { account: 'perso' })
    await expect(owner.mutation(api.ledger.removeAccount, { account: 'inconnu' })).rejects.toThrow(/introuvable/)

    // Encore déclaré (« Annuler ») : rien n'est effacé.
    await t.action(internal.banks.purgeAccount, { userId: (await t.run((ctx) => ctx.db.query('users').first()))!._id, account: 'perso', bank: 'boursobank' })
    expect(await t.run((ctx) => ctx.db.query('transactions').collect())).toHaveLength(2)

    await dropAccount(t, 'perso')
    calls.length = 0
    await t.action(internal.banks.purgeAccount, { userId: (await t.run((ctx) => ctx.db.query('users').first()))!._id, account: 'perso', bank: 'boursobank' })
    const left = await t.run(async (ctx) => ({
      transactions: await ctx.db.query('transactions').collect(),
      annotations: await ctx.db.query('annotations').collect(),
      balances: await ctx.db.query('balances').collect(),
      imports: await ctx.db.query('imports').collect(),
      bankLinks: await ctx.db.query('bankLinks').collect(),
    }))
    expect(left).toMatchObject({ transactions: [], annotations: [], balances: [], imports: [{ accounts: ['livret'] }], bankLinks: [] })
    expect(calls).toMatchObject([{ method: 'DELETE', path: '/sessions/sess-1' }])
  })

  it('supprimer un compte garde l’accès quand un autre compte de la banque est connecté', async () => {
    const { t, owner } = await linked()
    await t.run(async (ctx) => {
      const userId = (await ctx.db.query('users').first())!._id
      const perso = (await ctx.db.query('accounts').collect()).find((a) => a.accountId === 'perso')!
      await ctx.db.delete(perso._id)
      await ctx.db.insert('accounts', {
        userId,
        accountId: 'joint',
        bank: 'boursobank',
        type: 'current',
        name: 'Joint',
        syncFrom: '2026-10-01',
        autoRuleCreated: false,
      })
    })
    const userId = (await t.run((ctx) => ctx.db.query('users').first()))!._id
    await t.action(internal.banks.purgeAccount, { userId, account: 'perso', bank: 'boursobank' })
    expect((await owner.query(api.banks.status, {})).links).toHaveLength(1)
  })

  it('connecte une banque DSP2 hors registre : available(country) → start → complete (auto-rattachement) → sync → purgeAccount', async () => {
    const { t, owner } = await setup()

    // 1. available : FR par défaut inclut les banques hors registre ; DE retourne N26 Bank.
    expect(await owner.action(api.banks.available, {})).toEqual([
      { name: 'Boursorama', country: 'FR', bank: 'boursobank', beta: false },
      { name: 'Crédit Agricole', country: 'FR', bank: 'credit-agricole', beta: true },
    ])
    const deBanks = await owner.action(api.banks.available, { country: 'DE' })
    expect(deBanks).toEqual([{ name: 'N26 Bank', country: 'DE', bank: 'n26-bank', beta: false }])
    expect(calls.at(-1)!.path).toBe('/aspsps?country=DE&psu_type=personal')

    // Déclaration d'un compte N26 sans numéro (aucun CSV préalable).
    await owner.mutation(api.settings.addAccount, {
      id: 'n26-perso',
      bank: 'n26-bank',
      bankName: 'N26 Bank',
      aspsp: { name: 'N26 Bank', country: 'DE' },
      type: 'current',
      name: 'N26',
    })

    // 2. start : accepte toute banque DSP2 et lit maximum_consent_validity sur le pays fourni (90 j).
    calls.length = 0
    await owner.action(api.banks.start, { name: 'N26 Bank', country: 'DE', account: 'n26-perso' })
    expect(calls.some((c) => c.path === '/aspsps?country=DE&psu_type=personal')).toBe(true)
    const auth = calls.find((c) => c.path === '/auth')!.body as { state: string; access: { valid_until: string } }
    expect(auth.access.valid_until).toBe('2027-01-19T09:00:00.000Z')

    // 3. complete : 1 seul compte non-carte libre → auto-rattachement du numéro, bascule et première lecture.
    bank.accounts = [
      { uid: 'u-n26', account_id: { iban: 'DE89370400440532013000' }, name: 'M DUPONT', cash_account_type: 'CACC' },
      { uid: 'u-n26-card', name: 'Mastercard', cash_account_type: 'CARD', identification_hash: 'h-n26' },
    ]
    const done = await owner.action(api.banks.complete, { code: 'code-n26', state: auth.state })
    expect(done).toEqual({
      name: 'N26 Bank',
      validUntil: '2026-10-21T10:00:00Z',
      missing: [],
      connected: { account: 'n26-perso', from: '2026-07-24', added: 1 },
    })

    const savedAccount = await t.run(async (ctx) =>
      (await ctx.db.query('accounts').collect()).find((a) => a.accountId === 'n26-perso'),
    )
    expect(savedAccount).toMatchObject({
      bank: 'n26-bank',
      bankName: 'N26 Bank',
      aspsp: { name: 'N26 Bank', country: 'DE' },
      number: 'DE89370400440532013000',
      syncFrom: '2026-07-24',
    })

    // 4. Vérification de l'opération convertie via ISO 20022 et d'une seconde sync une heure plus tard.
    const exported = await owner.query(api.ledger.exportAll, {})
    expect(exported.transactions).toMatchObject([
      { id: 'eb:n26-bank:DE89370400440532013000:n26-ref-1', kind: 'card', label: 'BIO C BON', amount: -1890 },
    ])
    expect((await owner.query(api.ledger.meta, {})).balances).toEqual([
      { account: 'n26-perso', amount: 25000, asOf: '2026-10-20' },
    ])

    await t.run(async (ctx) => {
      const link = (await ctx.db.query('bankLinks').first())!
      await ctx.db.patch(link._id, { validUntil: '2026-10-22T00:00:00Z' })
    })
    vi.setSystemTime(new Date('2026-10-21T10:00:00Z'))
    expect(await owner.action(api.banks.sync, { account: 'n26-perso' })).toEqual({ added: 0, read: 1 })

    // 5. purgeAccount : efface les données du compte et révoque la session.
    await dropAccount(t, 'n26-perso')
    calls.length = 0
    const userId = (await t.run((ctx) => ctx.db.query('users').first()))!._id
    await t.action(internal.banks.purgeAccount, { userId, account: 'n26-perso', bank: 'n26-bank' })
    expect(await t.run((ctx) => ctx.db.query('transactions').collect())).toEqual([])
    expect(await t.run((ctx) => ctx.db.query('bankLinks').collect())).toEqual([])
    expect(calls).toMatchObject([{ method: 'DELETE', path: '/sessions/sess-1' }])
  })

  it('ne choisit pas automatiquement un numéro quand la session expose plusieurs comptes libres', async () => {
    const { t, owner } = await setup()
    await owner.mutation(api.settings.addAccount, {
      id: 'ca-perso',
      bank: 'credit-agricole',
      bankName: 'Crédit Agricole',
      aspsp: { name: 'Crédit Agricole', country: 'FR' },
      type: 'current',
      name: 'CA Perso',
    })
    bank.accounts = [
      { uid: 'u-ca-1', account_id: { iban: 'FR7630004000010001111111190' }, name: 'Compte 1', cash_account_type: 'CACC' },
      { uid: 'u-ca-2', account_id: { iban: 'FR7630004000010002222222290' }, name: 'Compte 2', cash_account_type: 'CACC' },
    ]
    calls.length = 0
    await owner.action(api.banks.start, { name: 'Crédit Agricole', country: 'FR', account: 'ca-perso' })
    const { state } = calls.find((c) => c.path === '/auth')!.body as { state: string }
    const done = await owner.action(api.banks.complete, { code: 'code-ca', state })
    expect(done.connected).toEqual({ account: 'ca-perso', error: expect.stringMatching(/inconnu/) })
    const savedAccount = await t.run(async (ctx) =>
      (await ctx.db.query('accounts').collect()).find((a) => a.accountId === 'ca-perso'),
    )
    expect(savedAccount?.number).toBeUndefined()
    expect(savedAccount?.syncFrom).toBeUndefined()
    expect((await owner.query(api.banks.status, {})).links).toHaveLength(1)
  })
})
