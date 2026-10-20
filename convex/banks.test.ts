// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BankPreview } from '../src/domain/enableBanking'
import { api } from './_generated/api'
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
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("dit si l'application est configurée, au seul propriétaire", async () => {
    const { owner, other } = await setup()
    expect(await owner.query(api.banks.status, {})).toEqual({ configured: true, redirectUrl: 'https://budgette.example/reglages/donnees' })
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

  it('lit comptes, soldes et opérations sans rien enregistrer', async () => {
    const { t, owner } = await setup()
    expect(await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })).toBe('https://banque.example/auth')
    const auth = calls.find((c) => c.path === '/auth')!.body as { state: string; redirect_url: string; access: { valid_until: string } }
    // L'adresse de retour est reprise telle que l'application la déclare.
    expect(auth.redirect_url).toBe('https://budgette.example/reglages/donnees/')
    expect(Date.parse(auth.access.valid_until) - Date.now()).toBeLessThanOrEqual(86_400_000)

    const preview: BankPreview = await owner.action(api.banks.complete, { code: 'code-1', state: auth.state })
    expect(preview).toMatchObject({ sessionId: 'sess-1', bank: 'boursobank', validUntil: '2026-10-21T10:00:00Z' })
    const [current, card] = preview.accounts
    expect(current.proposal).toMatchObject({ id: 'boursobank:00012345678', name: 'BoursoBank', number: '00012345678' })
    expect(current.closing).toEqual({ amount: 10040, asOf: '2026-10-19' })
    expect(current.transactions.map((r) => [r.raw.status, r.tx?.id, r.tx?.label])).toEqual([
      ['BOOK', 'eb:boursobank:00012345678:ref-1', 'MONOPRIX'],
      ['PDNG', expect.stringMatching(/^eb:boursobank:00012345678:2026-10-19:-400:/), 'BOULANGERIE'],
    ])
    expect(card).toMatchObject({ card: true, transactions: [] })
    expect(card.error).toMatch(/400/)

    // Seule l'autorisation en cours est passée par la base, et elle en est repartie.
    const tables = await t.run(async (ctx) => ({
      transactions: await ctx.db.query('transactions').collect(),
      bankLinks: await ctx.db.query('bankLinks').collect(),
      bankAuths: await ctx.db.query('bankAuths').collect(),
    }))
    expect(tables).toEqual({ transactions: [], bankLinks: [], bankAuths: [] })

    // Une autorisation ne sert qu'une fois.
    await expect(owner.action(api.banks.complete, { code: 'code-1', state: auth.state })).rejects.toThrow(/plus valable/)
  })

  it("refuse l'autorisation commencée par un autre", async () => {
    const { owner, other } = await setup()
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    const { state } = calls.find((c) => c.path === '/auth')!.body as { state: string }
    await expect(other.action(api.banks.complete, { code: 'c', state })).rejects.toThrow()
  })
})
