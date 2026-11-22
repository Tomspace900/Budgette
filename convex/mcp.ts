import { ConvexError, v } from 'convex/values'
import { YEARLY_SMOOTHING } from '../src/domain/budget'
import {
  DEFAULT_SETTINGS,
  goalOf,
  goalsOf,
  incomesOf,
  isValidRule,
  resolveCategory,
} from '../src/domain/settings'
import { internal } from './_generated/api'
import { httpAction, internalMutation, internalQuery } from './_generated/server'
import { patchAnnotation, refreshAfterClassification, rename } from './annotations'
import { buildSettingsFrom, toAnnotationItem } from './flows'
import {
  loadSavingsTransactionsForUser,
  loadTransactionById,
  loadUnclassifiedForUser,
  runServerSearch,
} from './ledger'
import { hashToken } from './mcpTokens'
import { insertRuleForUser, loadAccounts, loadStoredSettings } from './settings'
import { affectedMonthsFrom, recomputeMonthSummaries } from './summaries'

const PROTOCOL_VERSION = '2025-03-26'
const SERVER_INFO = { name: 'budgette', version: '1.41.0' }
const MONTH_RE = /^\d{4}-\d{2}$/

const MCP_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id',
}

interface McpToolDef {
  name: string
  description: string
  scope: 'read' | 'write'
  inputSchema: Record<string, unknown>
}

const MCP_TOOLS: McpToolDef[] = [
  {
    name: 'get_month_summary',
    description: 'Résumé budgétaire matérialisé pour un mois donné (YYYY-MM). Tous les montants sont en centimes.',
    scope: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'Mois budgétaire au format YYYY-MM.' },
      },
      required: ['month'],
    },
  },
  {
    name: 'list_month_summaries',
    description: 'Liste les résumés mensuels matérialisés, filtrables par période (YYYY-MM). Montants en centimes.',
    scope: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Mois de début inclus (YYYY-MM).' },
        to: { type: 'string', description: 'Mois de fin inclus (YYYY-MM).' },
        limit: { type: 'integer', description: 'Nombre maximal de mois renvoyés (défaut 12, max 60).' },
      },
    },
  },
  {
    name: 'search_transactions',
    description:
      'Recherche des opérations bancaires (DSL Budgette : mots, montants, périodes, cat:, compte:) avec filtres optionnels.',
    scope: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Requête de recherche (DSL Budgette).' },
        account: { type: 'string', description: 'Identifiant du compte.' },
        categoryId: { type: 'string', description: 'Identifiant de catégorie.' },
        hideInternal: { type: 'boolean', description: 'Exclure les virements internes.' },
        onlyOutside: { type: 'boolean', description: 'Uniquement les opérations exceptionnelles ou lissées.' },
        limit: { type: 'integer', description: 'Nombre maximal de résultats (défaut 50, max 200).' },
      },
    },
  },
  {
    name: 'get_transaction',
    description: "Détail complet d'une opération bancaire, son annotation et sa catégorie résolue.",
    scope: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        txId: { type: 'string', description: "Identifiant stable de l'opération." },
      },
      required: ['txId'],
    },
  },
  {
    name: 'get_settings',
    description: 'Réglages complets du budget : comptes, catégories, lignes, règles, budgets datés et projection.',
    scope: 'read',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'list_unclassified',
    description: 'Liste les opérations restant à classer (pour un mois donné ou tous les mois concernés).',
    scope: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'Mois budgétaire optionnel (YYYY-MM).' },
        limit: { type: 'integer', description: 'Nombre maximal de résultats (défaut 50, max 200).' },
      },
    },
  },
  {
    name: 'get_savings_overview',
    description: "Vue d'ensemble de l'épargne : livrets, matelas d'urgence, placements, objectifs et projection.",
    scope: 'read',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'annotate_transaction',
    description:
      "Modifie l'annotation d'une opération (catégorie, ligne prévue, exceptionnelle, lissage, libellé, description) et recalcule les résumés.",
    scope: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        txId: { type: 'string', description: "Identifiant de l'opération." },
        categoryId: { type: ['string', 'null'], description: 'Identifiant de catégorie, ou null pour rendre la main aux règles.' },
        plannedId: {
          type: ['string', 'null'],
          description: 'Identifiant de ligne prévue, chaîne vide pour détacher, ou null pour rendre la main aux règles.',
        },
        exceptional: { type: 'boolean', description: 'Marquer comme exceptionnelle (exclusif du lissage).' },
        smoothMonths: { type: ['integer', 'null'], description: 'Lissage sur 2 à 60 mois, ou null pour arrêter.' },
        label: { type: ['string', 'null'], description: 'Libellé choisi, ou null pour effacer.' },
        description: { type: ['string', 'null'], description: 'Description courte, ou null pour effacer.' },
      },
      required: ['txId'],
    },
  },
  {
    name: 'create_rule',
    description: 'Crée une règle de classement automatique et recalcule les mois budgétaires et résumés.',
    scope: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        categoryId: { type: 'string', description: 'Identifiant de catégorie cible.' },
        plannedId: { type: 'string', description: 'Identifiant de ligne prévue optionnelle.' },
        contains: { type: 'string', description: 'Texte contenu dans le libellé.' },
        merchant: { type: 'string', description: 'Libellé exact (casse et espaces ignorés).' },
        amount: { type: 'integer', description: 'Montant exact signé en centimes.' },
        account: { type: 'string', description: 'Identifiant de compte.' },
        mcc: { type: 'array', items: { type: 'string' }, description: 'Codes marchands (MCC).' },
      },
      required: ['categoryId'],
    },
  },
]

const TOOLS_BY_NAME = new Map(MCP_TOOLS.map((t) => [t.name, t]))

// --- Internal Queries (Read Tools) ---

export const getMonthSummary = internalQuery({
  args: { userId: v.id('users'), month: v.string() },
  handler: async (ctx, { userId, month }) => {
    if (!MONTH_RE.test(month)) throw new ConvexError('Format de mois invalide (attendu : YYYY-MM).')
    const doc = await ctx.db
      .query('monthSummaries')
      .withIndex('by_user_month', (q) => q.eq('userId', userId).eq('month', month))
      .unique()
    if (!doc) return { month, found: false }
    const { _id, _creationTime, userId: _owner, ...summary } = doc
    return { found: true, ...summary }
  },
})

export const listMonthSummaries = internalQuery({
  args: {
    userId: v.id('users'),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { userId, from, to, limit }) => {
    if (from !== undefined && !MONTH_RE.test(from)) throw new ConvexError('Format de `from` invalide (attendu : YYYY-MM).')
    if (to !== undefined && !MONTH_RE.test(to)) throw new ConvexError('Format de `to` invalide (attendu : YYYY-MM).')
    const docs = await ctx.db
      .query('monthSummaries')
      .withIndex('by_user_month', (q) => q.eq('userId', userId))
      .collect()
    const filtered = docs
      .filter((d) => (from === undefined || d.month >= from) && (to === undefined || d.month <= to))
      .map(({ _id, _creationTime, userId: _owner, ...rest }) => rest)
    const max = Math.max(1, Math.min(limit ?? 12, 60))
    const summaries = filtered.slice(-max)
    return { total: filtered.length, count: summaries.length, summaries }
  },
})

export const searchTransactionsTool = internalQuery({
  args: {
    userId: v.id('users'),
    query: v.optional(v.string()),
    account: v.optional(v.string()),
    categoryId: v.optional(v.string()),
    hideInternal: v.optional(v.boolean()),
    onlyOutside: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { userId, limit, query: q, ...filters }) => {
    const [saved, result] = await Promise.all([
      loadStoredSettings(ctx, userId),
      runServerSearch(ctx, userId, { query: q ?? '', ...filters }),
    ])
    const max = Math.max(1, Math.min(limit ?? 50, 200))
    const sliced = result.transactions.slice(0, max)
    const annByTx = new Map(result.annotations.map((a) => [a.txId, a]))
    const { settings } = buildSettingsFrom(saved, result.annotations)

    return {
      total: result.transactions.length,
      count: sliced.length,
      transactions: sliced.map((t) => {
        const ann = annByTx.get(t.id)
        const resolved = resolveCategory(t, settings)
        return {
          id: t.id,
          date: t.date,
          budgetMonth: t.budgetMonth,
          account: t.account,
          amount: t.amount,
          flow: t.flow,
          kind: t.kind,
          label: t.customLabel ?? t.label,
          rawLabel: t.rawLabel,
          ...(t.description ? { description: t.description } : {}),
          categoryId: resolved.categoryId,
          ...(resolved.plannedId ? { plannedId: resolved.plannedId } : {}),
          ...(ann?.exceptional ? { exceptional: true } : {}),
          ...(ann?.smoothMonths !== undefined ? { smoothMonths: ann.smoothMonths } : {}),
        }
      }),
    }
  },
})

export const getTransaction = internalQuery({
  args: { userId: v.id('users'), txId: v.string() },
  handler: async (ctx, { userId, txId }) => {
    const [loaded, saved] = await Promise.all([
      loadTransactionById(ctx, userId, txId),
      loadStoredSettings(ctx, userId),
    ])
    if (!loaded) throw new ConvexError(`Opération introuvable : ${txId}`)
    const { settings } = buildSettingsFrom(saved, loaded.annotation ? [loaded.annotation] : [])
    const resolved = resolveCategory(loaded.transaction, settings)
    return {
      transaction: loaded.transaction,
      annotation: loaded.annotation ? toAnnotationItem(loaded.annotation) : null,
      resolved,
    }
  },
})

export const getSettingsTool = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }) => {
    return (await loadStoredSettings(ctx, userId)) ?? DEFAULT_SETTINGS
  },
})

export const listUnclassified = internalQuery({
  args: {
    userId: v.id('users'),
    month: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { userId, month, limit }) => {
    if (month !== undefined && !MONTH_RE.test(month)) {
      throw new ConvexError('Format de mois invalide (attendu : YYYY-MM).')
    }
    const { transactions } = await loadUnclassifiedForUser(ctx, userId, month)
    const max = Math.max(1, Math.min(limit ?? 50, 200))
    const sliced = transactions.slice(0, max)
    return {
      total: transactions.length,
      count: sliced.length,
      transactions: sliced.map((t) => ({
        id: t.id,
        date: t.date,
        budgetMonth: t.budgetMonth,
        account: t.account,
        amount: t.amount,
        kind: t.kind,
        label: t.customLabel ?? t.label,
        rawLabel: t.rawLabel,
        ...(t.description ? { description: t.description } : {}),
        ...(t.mcc ? { mcc: t.mcc } : {}),
      })),
    }
  },
})

export const getSavingsOverview = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }) => {
    const [saved, accounts, balanceDocs, summaries, savingsTxs] = await Promise.all([
      loadStoredSettings(ctx, userId),
      loadAccounts(ctx, userId),
      ctx.db.query('balances').withIndex('by_user_account', (q) => q.eq('userId', userId)).collect(),
      ctx.db.query('monthSummaries').withIndex('by_user_month', (q) => q.eq('userId', userId)).collect(),
      loadSavingsTransactionsForUser(ctx, userId),
    ])
    const stored = saved ?? DEFAULT_SETTINGS
    const balanceByAccount = new Map(balanceDocs.map((b) => [b.account, { amount: b.amount, asOf: b.asOf }]))
    const settingsForGoal = { ...stored, accounts }

    const savingsAccounts = accounts
      .filter((a) => a.type === 'savings')
      .map((a) => {
        const balance = balanceByAccount.get(a.id) ?? null
        const goal = goalOf(a.id, settingsForGoal)
        return {
          id: a.id,
          name: a.name,
          bank: a.bank,
          goalId: goal?.id ?? null,
          balance: balance?.amount ?? null,
          asOf: balance?.asOf ?? null,
        }
      })

    const knownSavingsBalances = savingsAccounts.filter((a) => a.balance !== null)
    const livretTotal =
      knownSavingsBalances.length > 0 ? knownSavingsBalances.reduce((sum, a) => sum + (a.balance ?? 0), 0) : null

    const investedByAccount = new Map<string, number>()
    for (const t of savingsTxs) {
      if (t.kind !== 'trade') continue
      investedByAccount.set(t.account, (investedByAccount.get(t.account) ?? 0) - t.amount - (t.fee ?? 0))
    }

    const investmentAccounts = accounts
      .filter((a) => a.type === 'investment')
      .map((a) => {
        const goal = goalOf(a.id, settingsForGoal)
        const balance = balanceByAccount.get(a.id) ?? null
        return {
          id: a.id,
          name: a.name,
          bank: a.bank,
          goalId: goal?.id ?? null,
          netInvested: investedByAccount.get(a.id) ?? 0,
          balance: balance?.amount ?? null,
          asOf: balance?.asOf ?? null,
        }
      })

    const netTrades = investmentAccounts.reduce((sum, a) => sum + a.netInvested, 0)
    const savebackTotal = summaries.reduce((sum, s) => sum + s.saveback, 0)

    return {
      livretFloor: stored.livretFloor,
      livretTotal,
      availableAboveFloor: livretTotal !== null ? livretTotal - stored.livretFloor : null,
      belowFloor: livretTotal !== null && livretTotal < stored.livretFloor,
      savingsAccounts,
      investmentAccounts,
      investedTotal: (stored.projection.peaOpening ?? 0) + netTrades,
      savebackTotal,
      goals: goalsOf(stored),
      projection: stored.projection,
    }
  },
})

// --- Internal Mutations (Write Tools) ---

export const annotateTransaction = internalMutation({
  args: {
    userId: v.id('users'),
    txId: v.string(),
    categoryId: v.optional(v.union(v.string(), v.null())),
    plannedId: v.optional(v.union(v.string(), v.null())),
    exceptional: v.optional(v.boolean()),
    smoothMonths: v.optional(v.union(v.number(), v.null())),
    label: v.optional(v.union(v.string(), v.null())),
    description: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { userId, txId, categoryId, plannedId, exceptional, smoothMonths, label, description }) => {
    const [tx, before, saved] = await Promise.all([
      ctx.db.query('transactions').withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId)).unique(),
      ctx.db.query('annotations').withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId)).unique(),
      loadStoredSettings(ctx, userId),
    ])
    if (!tx) throw new ConvexError(`Opération introuvable : ${txId}`)

    const stored = saved ?? DEFAULT_SETTINGS
    if (typeof categoryId === 'string' && !stored.categories.some((c) => c.id === categoryId)) {
      throw new ConvexError(`Catégorie inconnue : ${categoryId}`)
    }
    if (typeof plannedId === 'string' && plannedId !== '') {
      const validLineIds = new Set([
        ...stored.planned.map((p) => p.id),
        ...incomesOf(stored).map((i) => i.id),
        ...goalsOf(stored).map((g) => g.id),
      ])
      if (!validLineIds.has(plannedId)) {
        throw new ConvexError(`Ligne budgétaire inconnue : ${plannedId}`)
      }
    }
    if (exceptional === true && typeof smoothMonths === 'number') {
      throw new ConvexError('Une opération ne peut pas être à la fois exceptionnelle et lissée.')
    }
    if (typeof smoothMonths === 'number' && (!Number.isInteger(smoothMonths) || smoothMonths < 2 || smoothMonths > 60)) {
      throw new ConvexError('Le lissage doit être un entier entre 2 et 60 mois.')
    }

    const change: {
      assignment?: string
      aiAccepted?: boolean
      planned?: string
      exceptional?: boolean
      smoothMonths?: number
    } = {}
    let hasBudgetPatch = false
    if (categoryId !== undefined) {
      change.assignment = categoryId ?? undefined
      change.aiAccepted = undefined
      hasBudgetPatch = true
    }
    if (plannedId !== undefined) {
      change.planned = plannedId ?? undefined
      hasBudgetPatch = true
    }
    if (exceptional !== undefined) {
      change.exceptional = exceptional || undefined
      if (exceptional) change.smoothMonths = undefined
      hasBudgetPatch = true
    }
    if (smoothMonths !== undefined) {
      change.smoothMonths = smoothMonths ?? undefined
      if (smoothMonths !== null) change.exceptional = undefined
      hasBudgetPatch = true
    }

    if (hasBudgetPatch) {
      await patchAnnotation(ctx, userId, txId, change)
    }
    if (label !== undefined || description !== undefined) {
      await rename(ctx, userId, { txId, label, description })
    }

    if (categoryId !== undefined || plannedId !== undefined) {
      await refreshAfterClassification(ctx, userId, txId)
    }
    if ((exceptional !== undefined || smoothMonths !== undefined) && !tx.superseded) {
      const currentTx = await ctx.db.get(tx._id)
      const budgetMonth = currentTx?.budgetMonth ?? tx.budgetMonth
      const span = Math.max(before?.smoothMonths ?? 1, typeof smoothMonths === 'number' ? smoothMonths : 1, YEARLY_SMOOTHING)
      await recomputeMonthSummaries(ctx, userId, await affectedMonthsFrom(ctx, userId, budgetMonth, span))
    }

    const updated = await ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId))
      .unique()
    return { txId, annotation: updated ? toAnnotationItem(updated) : null }
  },
})

export const createRule = internalMutation({
  args: {
    userId: v.id('users'),
    categoryId: v.string(),
    plannedId: v.optional(v.string()),
    contains: v.optional(v.string()),
    merchant: v.optional(v.string()),
    amount: v.optional(v.number()),
    account: v.optional(v.string()),
    mcc: v.optional(v.array(v.string())),
  },
  handler: async (ctx, { userId, categoryId, plannedId, contains, merchant, amount, account, mcc }) => {
    const stored = (await loadStoredSettings(ctx, userId)) ?? DEFAULT_SETTINGS
    if (!stored.categories.some((c) => c.id === categoryId)) {
      throw new ConvexError(`Catégorie inconnue : ${categoryId}`)
    }
    if (plannedId !== undefined) {
      const validLineIds = new Set([
        ...stored.planned.map((p) => p.id),
        ...incomesOf(stored).map((i) => i.id),
        ...goalsOf(stored).map((g) => g.id),
      ])
      if (!validLineIds.has(plannedId)) {
        throw new ConvexError(`Ligne budgétaire inconnue : ${plannedId}`)
      }
    }
    if (account !== undefined && !(stored.accounts ?? []).some((a) => a.id === account)) {
      throw new ConvexError(`Compte inconnu : ${account}`)
    }
    if (amount !== undefined && !Number.isInteger(amount)) {
      throw new ConvexError('Le montant doit être un entier en centimes.')
    }

    const fields = {
      categoryId,
      ...(plannedId !== undefined ? { plannedId } : {}),
      ...(contains?.trim() ? { contains: contains.trim() } : {}),
      ...(merchant?.trim() ? { merchant: merchant.trim() } : {}),
      ...(amount !== undefined ? { amount } : {}),
      ...(account !== undefined ? { account } : {}),
      ...(mcc && mcc.length > 0 ? { mcc } : {}),
    }
    if (!isValidRule(fields)) {
      throw new ConvexError('Une règle doit contenir au moins un libellé, un code marchand ou un compte.')
    }

    const ruleId = `r_${crypto.randomUUID().slice(0, 8)}`
    await insertRuleForUser(ctx, userId, ruleId, fields)
    return { ruleId, rule: { id: ruleId, ...fields } }
  },
})

// --- HTTP Transport (Streamable HTTP / JSON-RPC 2.0) ---

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...MCP_CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  })
}

function rpcError(id: string | number | null, code: number, message: string, status = 200): Response {
  return jsonResponse({ jsonrpc: '2.0', id, error: { code, message } }, status)
}

function rpcResult(id: string | number | null, result: unknown): Response {
  return jsonResponse({ jsonrpc: '2.0', id, result }, 200)
}

function optionalString(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key]
  if (val === undefined) return undefined
  if (typeof val !== 'string') throw new ConvexError(`Paramètre « ${key} » invalide.`)
  return val
}

function optionalNullableString(obj: Record<string, unknown>, key: string): string | null | undefined {
  const val = obj[key]
  if (val === undefined || val === null) return val
  if (typeof val !== 'string') throw new ConvexError(`Paramètre « ${key} » invalide.`)
  return val
}

function optionalNumber(obj: Record<string, unknown>, key: string): number | undefined {
  const val = obj[key]
  if (val === undefined) return undefined
  if (typeof val !== 'number' || !Number.isFinite(val)) throw new ConvexError(`Paramètre « ${key} » invalide.`)
  return val
}

function optionalNullableNumber(obj: Record<string, unknown>, key: string): number | null | undefined {
  const val = obj[key]
  if (val === undefined || val === null) return val
  if (typeof val !== 'number' || !Number.isFinite(val)) throw new ConvexError(`Paramètre « ${key} » invalide.`)
  return val
}

function optionalBoolean(obj: Record<string, unknown>, key: string): boolean | undefined {
  const val = obj[key]
  if (val === undefined) return undefined
  if (typeof val !== 'boolean') throw new ConvexError(`Paramètre « ${key} » invalide.`)
  return val
}

function optionalStringArray(obj: Record<string, unknown>, key: string): string[] | undefined {
  const val = obj[key]
  if (val === undefined) return undefined
  if (!Array.isArray(val) || !val.every((item) => typeof item === 'string')) {
    throw new ConvexError(`Paramètre « ${key} » invalide.`)
  }
  return val
}

function errorMessage(error: unknown): string {
  if (error instanceof ConvexError) {
    return typeof error.data === 'string' ? error.data : JSON.stringify(error.data)
  }
  return error instanceof Error ? error.message : String(error)
}

export const handleMcpOptions = httpAction(async () => new Response(null, { status: 204, headers: MCP_CORS_HEADERS }))

export const handleMcpGet = httpAction(async () => {
  return new Response('Method Not Allowed', {
    status: 405,
    headers: { ...MCP_CORS_HEADERS, Allow: 'POST, OPTIONS' },
  })
})

export const handleMcp = httpAction(async (ctx, request) => {
  const authHeader = request.headers.get('Authorization') ?? ''
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim())
  if (!match) {
    return jsonResponse(
      { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Authentification requise.' } },
      401,
      { 'WWW-Authenticate': 'Bearer' },
    )
  }

  const tokenHash = await hashToken(match[1])
  const auth = await ctx.runMutation(internal.mcpTokens.verify, { tokenHash })
  if (!auth) {
    return jsonResponse(
      { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Jeton invalide ou révoqué.' } },
      401,
      { 'WWW-Authenticate': 'Bearer' },
    )
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return rpcError(null, -32700, 'JSON invalide.', 400)
  }

  const id = typeof body.id === 'string' || typeof body.id === 'number' ? body.id : null
  if (body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
    return rpcError(id, -32600, 'Requête JSON-RPC 2.0 invalide.', 400)
  }

  const { method } = body
  if (method === 'notifications/initialized' || (method.startsWith('notifications/') && body.id === undefined)) {
    return new Response(null, { status: 202, headers: MCP_CORS_HEADERS })
  }

  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
    })
  }

  if (method === 'ping') {
    return rpcResult(id, {})
  }

  if (method === 'tools/list') {
    const tools = MCP_TOOLS.filter((t) => auth.scope === 'write' || t.scope === 'read').map(
      ({ name, description, inputSchema }) => ({ name, description, inputSchema }),
    )
    return rpcResult(id, { tools })
  }

  if (method === 'tools/call') {
    const params = body.params
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      return rpcError(id, -32602, 'Paramètres invalides.')
    }
    const toolName = (params as Record<string, unknown>).name
    const rawArgs = (params as Record<string, unknown>).arguments ?? {}
    if (typeof toolName !== 'string' || typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs)) {
      return rpcError(id, -32602, 'Nom ou arguments d’outil invalides.')
    }

    const tool = TOOLS_BY_NAME.get(toolName)
    if (!tool) {
      return rpcError(id, -32602, `Outil inconnu : ${toolName}`)
    }
    if (tool.scope === 'write' && auth.scope !== 'write') {
      return rpcError(id, -32001, 'Portée insuffisante : ce jeton est en lecture seule.')
    }

    const args = rawArgs as Record<string, unknown>
    try {
      let data: unknown
      switch (toolName) {
        case 'get_month_summary': {
          const month = optionalString(args, 'month')
          if (!month) throw new ConvexError('Paramètre « month » requis.')
          data = await ctx.runQuery(internal.mcp.getMonthSummary, { userId: auth.userId, month })
          break
        }
        case 'list_month_summaries': {
          data = await ctx.runQuery(internal.mcp.listMonthSummaries, {
            userId: auth.userId,
            from: optionalString(args, 'from'),
            to: optionalString(args, 'to'),
            limit: optionalNumber(args, 'limit'),
          })
          break
        }
        case 'search_transactions': {
          data = await ctx.runQuery(internal.mcp.searchTransactionsTool, {
            userId: auth.userId,
            query: optionalString(args, 'query'),
            account: optionalString(args, 'account'),
            categoryId: optionalString(args, 'categoryId'),
            hideInternal: optionalBoolean(args, 'hideInternal'),
            onlyOutside: optionalBoolean(args, 'onlyOutside'),
            limit: optionalNumber(args, 'limit'),
          })
          break
        }
        case 'get_transaction': {
          const txId = optionalString(args, 'txId')
          if (!txId) throw new ConvexError('Paramètre « txId » requis.')
          data = await ctx.runQuery(internal.mcp.getTransaction, { userId: auth.userId, txId })
          break
        }
        case 'get_settings': {
          data = await ctx.runQuery(internal.mcp.getSettingsTool, { userId: auth.userId })
          break
        }
        case 'list_unclassified': {
          data = await ctx.runQuery(internal.mcp.listUnclassified, {
            userId: auth.userId,
            month: optionalString(args, 'month'),
            limit: optionalNumber(args, 'limit'),
          })
          break
        }
        case 'get_savings_overview': {
          data = await ctx.runQuery(internal.mcp.getSavingsOverview, { userId: auth.userId })
          break
        }
        case 'annotate_transaction': {
          const txId = optionalString(args, 'txId')
          if (!txId) throw new ConvexError('Paramètre « txId » requis.')
          data = await ctx.runMutation(internal.mcp.annotateTransaction, {
            userId: auth.userId,
            txId,
            categoryId: optionalNullableString(args, 'categoryId'),
            plannedId: optionalNullableString(args, 'plannedId'),
            exceptional: optionalBoolean(args, 'exceptional'),
            smoothMonths: optionalNullableNumber(args, 'smoothMonths'),
            label: optionalNullableString(args, 'label'),
            description: optionalNullableString(args, 'description'),
          })
          break
        }
        case 'create_rule': {
          const categoryId = optionalString(args, 'categoryId')
          if (!categoryId) throw new ConvexError('Paramètre « categoryId » requis.')
          data = await ctx.runMutation(internal.mcp.createRule, {
            userId: auth.userId,
            categoryId,
            plannedId: optionalString(args, 'plannedId'),
            contains: optionalString(args, 'contains'),
            merchant: optionalString(args, 'merchant'),
            amount: optionalNumber(args, 'amount'),
            account: optionalString(args, 'account'),
            mcc: optionalStringArray(args, 'mcc'),
          })
          break
        }
        default:
          return rpcError(id, -32602, `Outil inconnu : ${toolName}`)
      }
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      })
    } catch (error) {
      return rpcResult(id, {
        content: [{ type: 'text', text: errorMessage(error) }],
        isError: true,
      })
    }
  }

  return rpcError(id, -32601, `Méthode inconnue : ${method}`)
})
