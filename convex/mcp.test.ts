/// <reference types="vite/client" />
// @vitest-environment edge-runtime
import { convexTest } from 'convex-test'
import { describe, expect, it } from 'vitest'
import type { Transaction } from '../src/domain/types'
import { api, internal } from './_generated/api'
import { hashToken } from './mcpTokens'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')

const tx = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  id,
  account: 'bourso',
  bookedOn: '2026-09-10',
  date: '2026-09-10',
  budgetMonth: '2026-09',
  amount: -4500,
  kind: 'card',
  flow: 'external',
  label: 'BOULANGERIE PAUL',
  rawLabel: 'CB BOULANGERIE PAUL 10/09',
  isSalary: false,
  ...over,
})

async function setup() {
  const t = convexTest(schema, modules)
  const [ownerId, otherId] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'moi@example.com' }),
    await ctx.db.insert('users', { email: 'autre@example.com' }),
  ])
  return {
    t,
    ownerId,
    otherId,
    owner: t.withIdentity({ subject: `${ownerId}|session` }),
    other: t.withIdentity({ subject: `${otherId}|session` }),
  }
}

async function seedLedger(owner: Awaited<ReturnType<typeof setup>>['owner']) {
  await owner.mutation(api.settings.addAccount, {
    id: 'bourso',
    bank: 'boursobank',
    type: 'current',
    name: 'Bourso',
  })
  await owner.mutation(api.settings.addAccount, {
    id: 'livret',
    bank: 'boursobank',
    type: 'savings',
    name: 'Livret A',
  })
  await owner.mutation(api.settings.setLivretFloor, { amount: 300_000 })
  await owner.mutation(api.ledger.importFile, {
    fileName: 'sept.csv',
    bank: 'boursobank',
    accounts: ['bourso', 'livret'],
    from: '2026-09-01',
    to: '2026-09-30',
    transactions: [
      tx('tx:1', { label: 'MYSTERE SHOP', rawLabel: 'CB MYSTERE SHOP 10/09', amount: -4500 }),
      tx('tx:2', { label: 'CARREFOUR CITY', rawLabel: 'CB CARREFOUR CITY 12/09', amount: -6200, date: '2026-09-12', bookedOn: '2026-09-12' }),
      tx('tx:3', { label: 'CAFE DU COIN', rawLabel: 'CB CAFE DU COIN 15/09', amount: -850, date: '2026-09-15', bookedOn: '2026-09-15' }),
    ],
    closingBalances: [
      { account: 'bourso', amount: 150_000, asOf: '2026-09-30' },
      { account: 'livret', amount: 500_000, asOf: '2026-09-30' },
    ],
  })
}

async function postMcp(
  t: ReturnType<typeof convexTest>,
  body: unknown,
  token?: string,
): Promise<{ status: number; headers: Headers; json: Record<string, unknown> | null }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token !== undefined) headers.Authorization = `Bearer ${token}`
  const res = await t.fetch('/api/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  const text = await res.text()
  return {
    status: res.status,
    headers: res.headers,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : null,
  }
}

function parseToolResult(json: Record<string, unknown> | null): { data: unknown; isError?: boolean } {
  const result = json?.result as { content: { type: string; text: string }[]; isError?: boolean }
  if (result.isError) return { data: result.content[0].text, isError: true }
  return { data: JSON.parse(result.content[0].text), isError: false }
}

describe('mcpTokens', () => {
  it('crée, hache, liste sans tokenHash et révoque un jeton', async () => {
    const { t, owner } = await setup()
    const created = await owner.mutation(api.mcpTokens.create, { name: 'Claude Desktop', scope: 'read' })
    expect(created.token.startsWith('bdg_')).toBe(true)
    expect(created.prefix).toBe(created.token.slice(0, 12))

    // Le hash SHA-256 est stocké en base, jamais le secret en clair.
    const stored = await t.run(async (ctx) => ctx.db.get(created._id))
    expect(stored?.tokenHash).toBe(await hashToken(created.token))
    expect(stored?.tokenHash).not.toBe(created.token)

    // `list` ne renvoie jamais `tokenHash`.
    const list = await owner.query(api.mcpTokens.list, {})
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ name: 'Claude Desktop', prefix: created.prefix, scope: 'read' })
    expect('tokenHash' in list[0]).toBe(false)

    // `verify` valide le jeton et renseigne `lastUsedAt`.
    const verified = await t.mutation(internal.mcpTokens.verify, { tokenHash: await hashToken(created.token) })
    expect(verified).toMatchObject({ scope: 'read' })
    const afterUse = await t.run(async (ctx) => ctx.db.get(created._id))
    expect(afterUse?.lastUsedAt).toBeTypeOf('number')

    // Révocation : `verify` renvoie `null`.
    await owner.mutation(api.mcpTokens.revoke, { tokenId: created._id })
    expect(await t.mutation(internal.mcpTokens.verify, { tokenHash: await hashToken(created.token) })).toBeNull()
  })

  it('isole les jetons entre utilisateurs', async () => {
    const { t, owner, other, otherId } = await setup()
    const created = await owner.mutation(api.mcpTokens.create, { name: 'Perso', scope: 'read' })

    await expect(other.query(api.mcpTokens.list, {})).rejects.toThrow('Accès refusé.')
    await expect(other.mutation(api.mcpTokens.create, { name: 'Autre', scope: 'read' })).rejects.toThrow('Accès refusé.')
    await expect(other.mutation(api.mcpTokens.revoke, { tokenId: created._id })).rejects.toThrow('Accès refusé.')

    // Un jeton inséré en base pour un autre utilisateur est refusé par `verify`.
    const fakeHash = await hashToken('bdg_other_user_token')
    await t.run(async (ctx) => {
      await ctx.db.insert('mcpTokens', {
        userId: otherId,
        name: 'Intrus',
        prefix: 'bdg_other_us',
        tokenHash: fakeHash,
        scope: 'write',
        createdAt: Date.now(),
      })
    })
    expect(await t.mutation(internal.mcpTokens.verify, { tokenHash: fakeHash })).toBeNull()
  })
})

describe('endpoint /api/mcp (transport, auth et protocole)', () => {
  it('gère OPTIONS (CORS), GET (405) et 401 sans/mauvais/révoqué jeton', async () => {
    const { t, owner } = await setup()

    const opt = await t.fetch('/api/mcp', { method: 'OPTIONS' })
    expect(opt.status).toBe(204)
    expect(opt.headers.get('Access-Control-Allow-Origin')).toBe('*')

    const get = await t.fetch('/api/mcp', { method: 'GET' })
    expect(get.status).toBe(405)
    expect(get.headers.get('Access-Control-Allow-Origin')).toBe('*')

    const noAuth = await postMcp(t, { jsonrpc: '2.0', id: 1, method: 'ping' })
    expect(noAuth.status).toBe(401)
    expect(noAuth.headers.get('Access-Control-Allow-Origin')).toBe('*')

    const badAuth = await postMcp(t, { jsonrpc: '2.0', id: 1, method: 'ping' }, 'bdg_invalide')
    expect(badAuth.status).toBe(401)

    const { _id, token } = await owner.mutation(api.mcpTokens.create, { name: 'Temp', scope: 'read' })
    await owner.mutation(api.mcpTokens.revoke, { tokenId: _id })
    const revokedAuth = await postMcp(t, { jsonrpc: '2.0', id: 1, method: 'ping' }, token)
    expect(revokedAuth.status).toBe(401)
  })

  it('répond à initialize, notifications/initialized, ping et filtre tools/list par portée', async () => {
    const { t, owner } = await setup()
    const readTok = (await owner.mutation(api.mcpTokens.create, { name: 'Read', scope: 'read' })).token
    const writeTok = (await owner.mutation(api.mcpTokens.create, { name: 'Write', scope: 'write' })).token

    const init = await postMcp(t, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, readTok)
    expect(init.status).toBe(200)
    expect(init.json?.result).toMatchObject({
      protocolVersion: '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name: 'budgette' },
    })

    const notif = await postMcp(t, { jsonrpc: '2.0', method: 'notifications/initialized' }, readTok)
    expect(notif.status).toBe(202)

    const ping = await postMcp(t, { jsonrpc: '2.0', id: 2, method: 'ping' }, readTok)
    expect(ping.status).toBe(200)
    expect(ping.json?.result).toEqual({})

    const readTools = await postMcp(t, { jsonrpc: '2.0', id: 3, method: 'tools/list' }, readTok)
    const readNames = (readTools.json?.result as { tools: { name: string }[] } | undefined)?.tools.map((x) => x.name)
    expect(readNames).toEqual([
      'get_month_summary',
      'list_month_summaries',
      'search_transactions',
      'get_transaction',
      'get_settings',
      'list_unclassified',
      'get_savings_overview',
    ])

    const writeTools = await postMcp(t, { jsonrpc: '2.0', id: 4, method: 'tools/list' }, writeTok)
    const writeNames = (writeTools.json?.result as { tools: { name: string }[] } | undefined)?.tools.map((x) => x.name)
    expect(writeNames).toHaveLength(9)
    expect(writeNames).toContain('annotate_transaction')
    expect(writeNames).toContain('create_rule')
  })
})

describe('outils MCP lecture et écriture', () => {
  it('exécute les 7 outils de lecture', async () => {
    const { t, owner } = await setup()
    await seedLedger(owner)
    const { token } = await owner.mutation(api.mcpTokens.create, { name: 'Read', scope: 'read' })

    const summaryRes = await postMcp(
      t,
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_month_summary', arguments: { month: '2026-09' } } },
      token,
    )
    const summary = parseToolResult(summaryRes.json).data as { found: boolean; month: string; txCount: number; unclassifiedCount: number }
    expect(summary).toMatchObject({ found: true, month: '2026-09', txCount: 3, unclassifiedCount: 2 })

    const listRes = await postMcp(
      t,
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_month_summaries', arguments: {} } },
      token,
    )
    const listData = parseToolResult(listRes.json).data as { total: number; summaries: { month: string }[] }
    expect(listData.total).toBe(1)
    expect(listData.summaries[0].month).toBe('2026-09')

    const searchRes = await postMcp(
      t,
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'search_transactions', arguments: { query: 'mystere' } } },
      token,
    )
    const searchData = parseToolResult(searchRes.json).data as { total: number; transactions: { id: string }[] }
    expect(searchData.total).toBe(1)
    expect(searchData.transactions[0].id).toBe('tx:1')

    const txRes = await postMcp(
      t,
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_transaction', arguments: { txId: 'tx:1' } } },
      token,
    )
    const txData = parseToolResult(txRes.json).data as { transaction: { id: string }; resolved: { categoryId: string } }
    expect(txData.transaction.id).toBe('tx:1')
    expect(txData.resolved.categoryId).toBe('misc')

    const settingsRes = await postMcp(
      t,
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_settings', arguments: {} } },
      token,
    )
    const settingsData = parseToolResult(settingsRes.json).data as { livretFloor: number; accounts: { id: string }[] }
    expect(settingsData.livretFloor).toBe(300_000)
    expect(settingsData.accounts.map((a) => a.id).sort()).toEqual(['bourso', 'livret'])

    const unclRes = await postMcp(
      t,
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'list_unclassified', arguments: { month: '2026-09' } } },
      token,
    )
    const unclData = parseToolResult(unclRes.json).data as { total: number; transactions: { id: string }[] }
    expect(unclData.total).toBe(2)
    expect(unclData.transactions.map((x) => x.id).sort()).toEqual(['tx:1', 'tx:3'])

    const savingsRes = await postMcp(
      t,
      { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_savings_overview', arguments: {} } },
      token,
    )
    const savingsData = parseToolResult(savingsRes.json).data as {
      livretFloor: number
      livretTotal: number
      availableAboveFloor: number
      belowFloor: boolean
    }
    expect(savingsData).toMatchObject({
      livretFloor: 300_000,
      livretTotal: 500_000,
      availableAboveFloor: 200_000,
      belowFloor: false,
    })
  })

  it('refuse les outils d’écriture avec un jeton en lecture seule', async () => {
    const { t, owner } = await setup()
    await seedLedger(owner)
    const { token } = await owner.mutation(api.mcpTokens.create, { name: 'Read', scope: 'read' })

    const res1 = await postMcp(
      t,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'annotate_transaction', arguments: { txId: 'tx:1', categoryId: 'outings' } },
      },
      token,
    )
    expect(res1.json?.error).toMatchObject({ code: -32001 })

    const res2 = await postMcp(
      t,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'create_rule', arguments: { categoryId: 'outings', contains: 'CAFE' } },
      },
      token,
    )
    expect(res2.json?.error).toMatchObject({ code: -32001 })
  })

  it('exécute annotate_transaction et create_rule avec jeton write et recalcule searchText + monthSummaries', async () => {
    const { t, owner } = await setup()
    await seedLedger(owner)
    const { token } = await owner.mutation(api.mcpTokens.create, { name: 'Write', scope: 'write' })

    // 1. Validation : catégorie inconnue et conflit exceptionnelle + lissage.
    const badCat = await postMcp(
      t,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'annotate_transaction', arguments: { txId: 'tx:1', categoryId: 'inexistante' } },
      },
      token,
    )
    expect(parseToolResult(badCat.json).isError).toBe(true)

    const conflict = await postMcp(
      t,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'annotate_transaction', arguments: { txId: 'tx:1', exceptional: true, smoothMonths: 6 } },
      },
      token,
    )
    expect(parseToolResult(conflict.json).isError).toBe(true)

    // 2. Annotation valide : catégorie + libellé + description -> met à jour searchText et monthSummaries.
    const annRes = await postMcp(
      t,
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'annotate_transaction',
          arguments: {
            txId: 'tx:1',
            categoryId: 'outings',
            label: 'Bistrot du Port',
            description: 'Dîner équipe',
          },
        },
      },
      token,
    )
    expect(parseToolResult(annRes.json).isError).toBe(false)

    // Vérifie que `searchText` a bien été mis à jour.
    const searchAfter = await postMcp(
      t,
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'search_transactions', arguments: { query: 'Bistrot' } } },
      token,
    )
    const found = parseToolResult(searchAfter.json).data as { total: number; transactions: { id: string; categoryId: string }[] }
    expect(found.total).toBe(1)
    expect(found.transactions[0]).toMatchObject({ id: 'tx:1', categoryId: 'outings' })

    // Vérifie que `monthSummaries` a été recalculé (unclassifiedCount : 2 -> 1).
    const summaryAfterAnn = await postMcp(
      t,
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_month_summary', arguments: { month: '2026-09' } } },
      token,
    )
    expect(parseToolResult(summaryAfterAnn.json).data).toMatchObject({ unclassifiedCount: 1 })

    // 3. `create_rule` invalide (sans condition) -> isError.
    const badRule = await postMcp(
      t,
      {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'create_rule', arguments: { categoryId: 'outings', amount: -850 } },
      },
      token,
    )
    expect(parseToolResult(badRule.json).isError).toBe(true)

    // 4. `create_rule` valide -> classe `tx:3` et recalcule `monthSummaries` (unclassifiedCount : 1 -> 0).
    const ruleRes = await postMcp(
      t,
      {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'create_rule', arguments: { categoryId: 'outings', contains: 'CAFE DU COIN' } },
      },
      token,
    )
    expect(parseToolResult(ruleRes.json).isError).toBe(false)

    const summaryAfterRule = await postMcp(
      t,
      { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'get_month_summary', arguments: { month: '2026-09' } } },
      token,
    )
    expect(parseToolResult(summaryAfterRule.json).data).toMatchObject({ unclassifiedCount: 0 })
  })
})
