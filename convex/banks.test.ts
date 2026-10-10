/// <reference types="vite/client" />
// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EbTransaction } from '../src/domain/enableBanking'
import type { Transaction } from '../src/domain/types'
import { api, internal } from './_generated/api'
import { bankApiToken } from './bankApi'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')

const IBAN = 'FR7630004000010001234567890'
const ACCOUNT = 'boursobank:00012345678'

let current: ReturnType<typeof convexTest> | undefined

async function setup() {
  const t = convexTest(schema, modules)
  current = t
  const ownerId = await t.run((ctx) => ctx.db.insert('users', { email: 'moi@example.com' }))
  return { t, owner: t.withIdentity({ subject: `${ownerId}|session` }) }
}

/** Clé d'application fictive, au format que le portail Enable Banking fournit (PKCS#8). */
async function appKey() {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  const body = btoa(Array.from(der, (b) => String.fromCharCode(b)).join('')).replace(/(.{64})/g, '$1\n')
  return { pem: `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`, publicKey: pair.publicKey }
}

interface Bank {
  transactions: EbTransaction[]
  /** Adresses de retour déclarées par l'application ; par défaut, celle du site avec une barre finale. */
  redirectUrls?: string[]
  /** Opérations de la carte, présentée par la banque comme un compte à part ; absente, pas de carte. */
  card?: EbTransaction[]
  /** Réponse forcée pour les lectures de comptes (accès expiré…). */
  failure?: Response
}

/** Fausse API : enregistre les appels et répond comme Enable Banking. */
function stubApi(bank: Bank) {
  const calls: { method: string; url: string; body: any; authorization: string | null }[] = []
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(init.body as string) : null
    calls.push({ method, url: String(url), body, authorization: new Headers(init?.headers).get('authorization') })
    const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })
    if (url.hostname !== 'api.enablebanking.com') return new Response('inconnu', { status: 404 })
    if (url.pathname === '/aspsps') {
      return json({
        aspsps: [
          { name: 'Boursorama', country: 'FR', maximum_consent_validity: 15552000, beta: false },
          { name: 'Banque Inconnue', country: 'FR' },
        ],
      })
    }
    if (url.pathname === '/application') {
      return json({ name: 'Budgette', redirect_urls: bank.redirectUrls ?? ['https://budget.example.fr/reglages/donnees/'] })
    }
    if (url.pathname === '/auth') return json({ url: 'https://banque.example/autorisation', authorization_id: 'auth-1' })
    if (url.pathname === '/sessions' && method === 'POST') {
      return json({
        session_id: 'session-1',
        access: { valid_until: '2027-04-01T00:00:00Z' },
        accounts: [
          { uid: 'uid-courant', account_id: { iban: IBAN }, name: 'Perso', currency: 'EUR', cash_account_type: 'CACC' },
          ...(bank.card
            ? [{ uid: 'uid-carte', account_id: null, name: 'VISA ULTIM', cash_account_type: 'CARD', identification_hash: 'empreinte' }]
            : []),
        ],
      })
    }
    if (bank.failure) return bank.failure.clone()
    if (url.pathname === '/accounts/uid-courant/transactions') return json({ transactions: bank.transactions, continuation_key: null })
    if (url.pathname === '/accounts/uid-carte/transactions') return json({ transactions: bank.card ?? [], continuation_key: null })
    if (url.pathname === '/accounts/uid-carte/balances') {
      return json({ balances: [{ balance_amount: { currency: 'EUR', amount: '-320.00' }, balance_type: 'CLBD', reference_date: '2026-10-06' }] })
    }
    if (url.pathname === '/accounts/uid-courant/balances') {
      return json({ balances: [{ balance_amount: { currency: 'EUR', amount: '1490.40' }, balance_type: 'CLBD', reference_date: '2026-10-05' }] })
    }
    return new Response('inconnu', { status: 404 })
  })
  return calls
}

const ebTx = (ref: string, over: Partial<EbTransaction> = {}): EbTransaction => ({
  entry_reference: ref,
  transaction_amount: { currency: 'EUR', amount: '2.00' },
  credit_debit_indicator: 'DBIT',
  status: 'BOOK',
  booking_date: '2026-10-05',
  remittance_information: [`CARTE 04/10/26 CAFE ${ref} CB*1234`],
  ...over,
})

const csvTx = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  id,
  account: ACCOUNT,
  bookedOn: '2026-10-05',
  date: '2026-10-04',
  budgetMonth: '2026-10',
  amount: -200,
  kind: 'card',
  flow: 'external',
  label: 'CAFE',
  rawLabel: 'CARTE 04/10/26 CAFE CB*1234',
  isSalary: false,
  accountNumber: '00012345678',
  ...over,
})

const csvFile = (transactions: Transaction[]) => ({
  fileName: 'export.csv',
  bank: 'boursobank' as const,
  accounts: [ACCOUNT],
  from: '2026-10-01',
  to: '2026-10-05',
  transactions,
  closingBalances: [],
})

/** Relie la banque comme le ferait l'app : départ vers la banque, retour, rattachement du compte. */
async function link(owner: Awaited<ReturnType<typeof setup>>['owner'], calls: ReturnType<typeof stubApi>) {
  const [{ name, country, maxValidity }] = await owner.action(api.banks.available, {})
  const url = await owner.action(api.banks.start, { name, country, maxValidity })
  expect(url).toBe('https://banque.example/autorisation')
  const { state } = calls.find((c) => c.url.endsWith('/auth'))!.body
  const linked = await owner.action(api.banks.complete, { code: 'code-banque', state })
  await owner.mutation(api.banks.mapAccounts, { linkId: linked.id, accounts: [{ uid: 'uid-courant', account: ACCOUNT }] })
  return linked
}

beforeEach(async () => {
  vi.stubEnv('SITE_URL', 'https://budget.example.fr')
  vi.stubEnv('ENABLE_BANKING_APP_ID', 'app-123')
  vi.stubEnv('ENABLE_BANKING_PRIVATE_KEY', (await appKey()).pem)
})
afterEach(async () => {
  const t = current
  current = undefined
  if (t) {
    await vi.waitFor(async () => {
      const jobs = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())
      expect(jobs.filter((j) => j.state.kind === 'pending' || j.state.kind === 'inProgress')).toEqual([])
    })
  }
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('jeton', () => {
  it("signe en RS256 avec la clé de l'application, vérifiable par sa clé publique", async () => {
    const { pem, publicKey } = await appKey()
    vi.stubEnv('ENABLE_BANKING_PRIVATE_KEY', pem.replace(/\n/g, '\\n'))
    const token = await bankApiToken(Date.parse('2026-10-05T10:00:00Z'))
    const [header, payload, signature] = token.split('.')
    const decode = (part: string) => JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')))
    expect(decode(header)).toEqual({ typ: 'JWT', alg: 'RS256', kid: 'app-123' })
    expect(decode(payload)).toMatchObject({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', exp: decode(payload).iat + 3600 })
    const bytes = Uint8Array.from(atob(signature.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, bytes, new TextEncoder().encode(`${header}.${payload}`))
    expect(ok).toBe(true)
  })
  it("lit la clé quelle que soit sa saisie : retours à la ligne gardés, échappés ou remplacés par des espaces", async () => {
    const { pem, publicKey } = await appKey()
    for (const saisie of [pem, pem.replace(/\n/g, '\\n'), pem.replace(/\n/g, ' ')]) {
      vi.stubEnv('ENABLE_BANKING_PRIVATE_KEY', saisie)
      const [header, payload, signature] = (await bankApiToken()).split('.')
      const bytes = Uint8Array.from(atob(signature.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
      expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, bytes, new TextEncoder().encode(`${header}.${payload}`))).toBe(true)
    }
  })
})

describe('banque reliée', () => {
  it("ne propose que les banques que Budgette sait lire, et part vers la banque avec l'adresse de retour", async () => {
    const { owner } = await setup()
    const calls = stubApi({ transactions: [] })
    expect(await owner.action(api.banks.available, {})).toEqual([
      { name: 'Boursorama', country: 'FR', bank: 'boursobank', maxValidity: 15552000, beta: false },
    ])
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR', maxValidity: 15552000 })
    const auth = calls.find((c) => c.url.endsWith('/auth'))!
    expect(auth.body).toMatchObject({
      aspsp: { name: 'Boursorama', country: 'FR' },
      // Telle que l'application la déclare : l'API compare les adresses à la lettre.
      redirect_url: 'https://budget.example.fr/reglages/donnees/',
      psu_type: 'personal',
    })
    expect(auth.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
  })

  it("retrouve l'adresse de retour déclarée avec ou sans www, et nomme les deux adresses sinon", async () => {
    const { owner } = await setup()
    const bank: Bank = { transactions: [], redirectUrls: ['https://www.budget.example.fr/reglages/donnees'] }
    const calls = stubApi(bank)
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    expect(calls.find((c) => c.url.endsWith('/auth'))!.body.redirect_url).toBe('https://www.budget.example.fr/reglages/donnees')

    bank.redirectUrls = ['https://budgette.vercel.app/reglages/donnees']
    await expect(owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })).rejects.toThrow(
      "L'application Enable Banking ne déclare pas l'adresse de retour https://budget.example.fr/reglages/donnees (déclarées : https://budgette.vercel.app/reglages/donnees).",
    )
  })

  it('refuse un retour dont l’autorisation est inconnue ou déjà utilisée', async () => {
    const { owner } = await setup()
    const calls = stubApi({ transactions: [] })
    await expect(owner.action(api.banks.complete, { code: 'x', state: 'inconnu' })).rejects.toThrow("n'est plus valable")
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    const { state } = calls.find((c) => c.url.endsWith('/auth'))!.body
    await owner.action(api.banks.complete, { code: 'x', state })
    await expect(owner.action(api.banks.complete, { code: 'x', state })).rejects.toThrow("n'est plus valable")
  })

  it('propose le compte de la session comme un compte de relevé, numéro tiré de son IBAN', async () => {
    const { owner } = await setup()
    const calls = stubApi({ transactions: [] })
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    const { state } = calls.find((c) => c.url.endsWith('/auth'))!.body
    const linked = await owner.action(api.banks.complete, { code: 'x', state })
    expect(linked).toMatchObject({
      aspsp: { name: 'Boursorama', country: 'FR' },
      bank: 'boursobank',
      validUntil: '2027-04-01T00:00:00Z',
      expired: false,
      // Le nom de la session est celui du titulaire : le compte prend celui de la banque.
      accounts: [{ uid: 'uid-courant', proposal: { id: ACCOUNT, type: 'current', name: 'BoursoBank', number: '00012345678' } }],
    })
  })
})

describe('synchronisation', () => {
  it('reprend après le dernier relevé CSV, sans doublon le jour commun, et garde le solde', async () => {
    const { owner } = await setup()
    // Le relevé CSV s'arrêtait au 5 octobre, avec un café ce jour-là.
    await owner.mutation(api.ledger.importFile, csvFile([csvTx('b:csv-cafe')]))
    const calls = stubApi({ transactions: [ebTx('cafe'), ebTx('pain', { transaction_amount: { currency: 'EUR', amount: '1.20' } })] })
    await link(owner, calls)

    expect(await owner.action(api.banks.sync, {})).toEqual({ added: 1, errors: [] })
    const read = calls.find((c) => c.url.includes('/transactions'))!
    expect(new URL(read.url).searchParams.get('date_from')).toBe('2026-10-05')

    const all = await owner.query(api.ledger.transactions, {})
    expect(all.map((t) => t.id).sort()).toEqual(['b:csv-cafe', 'eb:boursobank:00012345678:pain'])
    expect((await owner.query(api.ledger.meta, {})).balances).toEqual([{ account: ACCOUNT, amount: 149040, asOf: '2026-10-05' }])

    // Un second passage ne rajoute rien.
    expect(await owner.action(api.banks.sync, {})).toEqual({ added: 0, errors: [] })
    const [status] = (await owner.query(api.banks.status, {})).links
    expect(status.lastAdded).toBe(0)
    expect(status.lastError).toBeUndefined()
  })

  it("un relevé CSV importé après coup remplace ce que la banque a donné, annotations comprises", async () => {
    const { owner } = await setup()
    const calls = stubApi({ transactions: [ebTx('cafe')] })
    await link(owner, calls)
    await owner.action(api.banks.sync, {})
    await owner.mutation(api.annotations.assign, { txId: 'eb:boursobank:00012345678:cafe', categoryId: 'restos' })
    expect(await owner.mutation(api.ledger.importFile, csvFile([csvTx('b:csv-cafe'), csvTx('b:csv-autre', { amount: -900 })]))).toEqual({
      added: 1,
      duplicates: 1,
    })
    expect((await owner.query(api.ledger.transactions, {})).map((t) => t.id).sort()).toEqual(['b:csv-autre', 'b:csv-cafe'])
    expect(await owner.query(api.annotations.list, {})).toEqual([{ txId: 'b:csv-cafe', assignment: 'restos' }])
    // La banque ne la redonne pas ensuite.
    expect(await owner.action(api.banks.sync, {})).toEqual({ added: 0, errors: [] })
  })

  it("marque l'accès expiré quand la banque le refuse, et ne le relit plus", async () => {
    const { owner } = await setup()
    const bank: Bank = { transactions: [] }
    const calls = stubApi(bank)
    await link(owner, calls)
    bank.failure = new Response(JSON.stringify({ error: 'EXPIRED_SESSION', message: 'Session expired' }), { status: 401 })
    const { errors } = await owner.action(api.banks.sync, {})
    expect(errors).toEqual(["Boursorama : L'accès à la banque a expiré : il faut le renouveler."])
    expect((await owner.query(api.banks.status, {})).links[0]).toMatchObject({ expired: true })

    const before = calls.length
    await owner.action(api.banks.sync, {})
    expect(calls.length).toBe(before)
  })

  it('un nouvel accès à la même banque garde les rattachements', async () => {
    const { owner } = await setup()
    const calls = stubApi({ transactions: [] })
    await link(owner, calls)
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    const { state } = calls.filter((c) => c.url.endsWith('/auth')).at(-1)!.body
    const renewed = await owner.action(api.banks.complete, { code: 'y', state })
    expect(renewed.accounts[0]).toMatchObject({ account: ACCOUNT })
    expect((await owner.query(api.banks.status, {})).links).toHaveLength(1)
  })

  it('ne lit pas une carte : ses paiements sont déjà dans le compte courant', async () => {
    const { owner } = await setup()
    const calls = stubApi({ transactions: [ebTx('velib')], card: [ebTx('velib-carte')] })
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    const { state } = calls.find((c) => c.url.endsWith('/auth'))!.body
    const linked = await owner.action(api.banks.complete, { code: 'x', state })
    expect(linked.accounts.find((a) => a.uid === 'uid-carte')).toMatchObject({ ignored: true, proposal: { name: 'Carte VISA ULTIM' } })
    await owner.mutation(api.banks.mapAccounts, { linkId: linked.id, accounts: [{ uid: 'uid-courant', account: ACCOUNT }] })
    expect(await owner.action(api.banks.sync, {})).toEqual({ added: 1, errors: [] })
    expect(calls.some((c) => c.url.includes('uid-carte'))).toBe(false)
  })

  it('un rattachement changé emporte les opérations, qui s’effacent devant les relevés du compte rejoint', async () => {
    const { owner } = await setup()
    // Le relevé CSV avait déjà le café.
    await owner.mutation(api.ledger.importFile, csvFile([csvTx('b:csv-cafe')]))
    const calls = stubApi({ transactions: [ebTx('cafe'), ebTx('pain', { transaction_amount: { currency: 'EUR', amount: '1.20' } })] })
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    const { state } = calls.find((c) => c.url.endsWith('/auth'))!.body
    const linked = await owner.action(api.banks.complete, { code: 'x', state })
    // Rattaché par erreur à un compte nouveau, à côté de celui des relevés.
    await owner.mutation(api.banks.mapAccounts, { linkId: linked.id, accounts: [{ uid: 'uid-courant', account: 'boursobank:nouveau' }] })
    await owner.action(api.banks.sync, {})
    await owner.mutation(api.annotations.assign, { txId: 'eb:boursobank:00012345678:pain', categoryId: 'courses' })

    await owner.mutation(api.banks.mapAccounts, { linkId: linked.id, accounts: [{ uid: 'uid-courant', account: ACCOUNT }] })
    const all = await owner.query(api.ledger.transactions, {})
    expect(all.map((t) => [t.id, t.account]).sort()).toEqual([
      ['b:csv-cafe', ACCOUNT],
      ['eb:boursobank:00012345678:pain', ACCOUNT],
    ])
    expect(await owner.query(api.annotations.list, {})).toEqual([{ txId: 'eb:boursobank:00012345678:pain', assignment: 'courses' }])
    expect(await owner.action(api.banks.sync, {})).toEqual({ added: 0, errors: [] })
  })

  it("une carte rattachée par une version précédente cesse d'être lue, ses opérations retirées", async () => {
    const { t, owner } = await setup()
    const calls = stubApi({ transactions: [ebTx('velib')], card: [ebTx('velib-carte')] })
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    const { state } = calls.find((c) => c.url.endsWith('/auth'))!.body
    const linked = await owner.action(api.banks.complete, { code: 'x', state })
    const CARD = 'boursobank:uid-carte'
    // Comme enregistrée avant la reconnaissance des cartes : un compte à part, déjà lu et annoté.
    const ownerId = await t.run(async (ctx) => {
      const doc = (await ctx.db.get(linked.id))!
      await ctx.db.patch(linked.id, {
        accounts: doc.accounts.map((a) =>
          a.uid === 'uid-carte'
            ? { uid: a.uid, proposal: { id: CARD, type: 'current' as const, name: 'Carte Visa Ultim - MR CAMILLE DUPONT' }, account: CARD, from: '2026-10-01' }
            : a,
        ),
      })
      return (await ctx.db.query('users').first())!._id
    })
    await owner.mutation(api.banks.mapAccounts, { linkId: linked.id, accounts: [{ uid: 'uid-courant', account: ACCOUNT }] })
    await t.run(async (ctx) => {
      const { id: _id, ...fields } = csvTx('eb:boursobank:uid-carte:velib-carte', { account: CARD })
      await ctx.db.insert('transactions', { userId: ownerId, txId: 'eb:boursobank:uid-carte:velib-carte', ...fields })
    })
    await owner.mutation(api.annotations.assign, { txId: 'eb:boursobank:uid-carte:velib-carte', categoryId: 'transports' })

    await owner.action(api.banks.sync, {})
    expect((await owner.query(api.ledger.transactions, {})).map((x) => x.id)).toEqual(['eb:boursobank:00012345678:velib'])
    expect(await owner.query(api.annotations.list, {})).toEqual([{ txId: 'eb:boursobank:00012345678:velib', assignment: 'transports' }])
    const [status] = (await owner.query(api.banks.status, {})).links
    expect(status.accounts.find((a) => a.uid === 'uid-carte')).toMatchObject({ ignored: true })
    expect(status.accounts.find((a) => a.uid === 'uid-carte')?.account).toBeUndefined()
    expect(calls.some((c) => c.url.includes('/accounts/uid-carte'))).toBe(false)
  })

  it("reprend les opérations lues sous l'ancien format d'identifiant, sans les doubler", async () => {
    const { t, owner } = await setup()
    const calls = stubApi({ transactions: [ebTx('cafe')] })
    await owner.action(api.banks.start, { name: 'Boursorama', country: 'FR' })
    const { state } = calls.find((c) => c.url.endsWith('/auth'))!.body
    const linked = await owner.action(api.banks.complete, { code: 'x', state })
    // Compte des premiers imports (`bourso`) ; une version précédente nommait l'opération d'après lui.
    await owner.mutation(api.banks.mapAccounts, { linkId: linked.id, accounts: [{ uid: 'uid-courant', account: 'bourso' }] })
    const ownerId = await t.run(async (ctx) => (await ctx.db.query('users').first())!._id)
    await t.run(async (ctx) => {
      const { id: _id, ...fields } = csvTx('eb:bourso:cafe', { account: 'bourso' })
      await ctx.db.insert('transactions', { userId: ownerId, txId: 'eb:bourso:cafe', ...fields })
    })
    await owner.mutation(api.annotations.setExceptional, { txId: 'eb:bourso:cafe', exceptional: true })

    expect(await owner.action(api.banks.sync, {})).toEqual({ added: 0, errors: [] })
    expect((await owner.query(api.ledger.transactions, {})).map((x) => x.id)).toEqual(['eb:boursobank:00012345678:cafe'])
    expect(await owner.query(api.annotations.list, {})).toEqual([{ txId: 'eb:boursobank:00012345678:cafe', exceptional: true }])
  })

  it('la synchronisation de fond ne fait rien sans configuration', async () => {
    const { t } = await setup()
    const calls = stubApi({ transactions: [] })
    vi.stubEnv('ENABLE_BANKING_APP_ID', '')
    await t.action(internal.banks.syncAll, {})
    expect(calls).toEqual([])
  })
})
