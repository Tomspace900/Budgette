import { ConvexError, type Infer, v } from 'convex/values'
import { hasConnector, sameNumber } from '../src/domain/accounts'
import {
  type BankPreview,
  type BankPreviewAccount,
  bankAccountKey,
  bankOfAspsp,
  closingBalance,
  type EbAspsp,
  type EbBalance,
  type EbSessionAccount,
  type EbTransaction,
  isCardAccount,
  readTransactions,
  sessionAccounts,
  READS_PER_DAY,
  readLimit,
  switchDate,
  syncStart,
  toTransactions,
} from '../src/domain/enableBanking'
import type { Bank } from '../src/domain/types'
import { internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { type ActionCtx, action, internalMutation, internalQuery, type MutationCtx, mutation, type QueryCtx, query } from './_generated/server'
import { BankApiError, bankApi, bankApiConfigured } from './bankApi'
import { toDomain, upsertTransactions } from './flows'
import { setBalances } from './ledger'
import { allowedOrigins, ownerId, relyingParty, requireOwner } from './lib'
import { scheduleNaming } from './naming'
import { bank, transactionFields } from './schema'
import { settingsDoc } from './settings'

/*
 * Banque reliée par Enable Banking. La lecture d'une banque ouvre une session, gardée dans
 * `bankLinks` avec les numéros de ses comptes, et s'affiche sans rien écrire d'autre (aperçu).
 * Un compte déclaré se rattache au compte de la banque de même numéro ; une fois basculé (au jour
 * de son dernier relevé), la synchronisation écrit les opérations de la banque à partir de cette date.
 */

const DAY_MS = 86_400_000
/** Durée d'accès demandée : une journée suffit pour lire et relire. */
const PREVIEW_CONSENT_MS = DAY_MS
/** Historique lu. */
const PREVIEW_DAYS = 90
/** Temps laissé pour passer par la banque avant que l'autorisation commencée ne soit oubliée. */
const AUTH_TTL_MS = 30 * 60_000

const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10)

const RETURN_PATH = '/reglages/donnees'
const withoutSlash = (url: string) => url.trim().replace(/\/+$/, '')

/** Adresse où la banque renvoie après l'autorisation : à déclarer dans l'application Enable Banking. */
export function redirectUrl(): string {
  return `${relyingParty().origin}${RETURN_PATH}`
}

/**
 * Adresse de retour telle que l'application Enable Banking la déclare : l'API refuse toute autre
 * écriture (barre finale, `www.`). Absente, l'erreur donne les deux adresses à comparer.
 */
export function registeredRedirect(registered: readonly string[]): string {
  const ours = allowedOrigins().map((origin) => `${origin}${RETURN_PATH}`)
  const found = registered.find((url) => ours.includes(withoutSlash(url)))
  if (found) return found.trim()
  throw new BankApiError(
    `L'application Enable Banking ne déclare pas l'adresse de retour ${redirectUrl()} (déclarées : ${registered.join(', ') || 'aucune'}).`,
    400,
  )
}

const aspsp = v.object({ name: v.string(), country: v.string() })

const linkSummary = v.object({
  bank,
  name: v.string(),
  validUntil: v.string(),
  accounts: v.array(
    v.object({
      number: v.optional(v.string()),
      card: v.boolean(),
      syncedAt: v.optional(v.string()),
      error: v.optional(v.string()),
      reads: v.array(v.string()),
    }),
  ),
})

/** Configuration et banques reliées, pour Réglages. Ni la clé ni la session ne sont renvoyées. */
export const status = query({
  args: {},
  returns: v.object({ configured: v.boolean(), redirectUrl: v.string(), links: v.array(linkSummary) }),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const links = await ctx.db
      .query('bankLinks')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    return {
      configured: bankApiConfigured(),
      redirectUrl: redirectUrl(),
      links: links.map((l) => ({
        bank: l.bank,
        name: l.aspsp.name,
        validUntil: l.validUntil,
        accounts: l.accounts.map(({ number, card, syncedAt, error, reads = [] }) => ({ number, card, syncedAt, error, reads })),
      })),
    }
  },
})

export const owner = internalQuery({
  args: {},
  returns: v.union(v.id('users'), v.null()),
  handler: (ctx) => ownerId(ctx),
})

async function requireOwnerAction(ctx: ActionCtx): Promise<Id<'users'>> {
  const userId = await ctx.runQuery(internal.banks.owner, {})
  if (!userId) throw new ConvexError('Accès refusé.')
  return userId
}

/** Erreur de l'API, rendue lisible côté navigateur. */
function readable(error: unknown): ConvexError<string> {
  return new ConvexError(error instanceof Error ? error.message : String(error))
}

/** Banques françaises que l'API propose et que Budgette sait lire. */
export const available = action({
  args: {},
  returns: v.array(v.object({ name: v.string(), country: v.string(), bank, beta: v.boolean() })),
  handler: async (ctx) => {
    await requireOwnerAction(ctx)
    try {
      const response = await bankApi<{ aspsps: EbAspsp[] } | EbAspsp[]>('GET', '/aspsps?country=FR&psu_type=personal')
      const list = Array.isArray(response) ? response : response.aspsps
      return list
        .flatMap((a) => {
          const known = bankOfAspsp(a.name)
          return known ? [{ name: a.name, country: a.country, bank: known, beta: Boolean(a.beta) }] : []
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
    } catch (error) {
      throw readable(error)
    }
  },
})

/** Commence l'autorisation : renvoie l'adresse de la banque, où le navigateur part s'authentifier. */
export const start = action({
  args: { name: v.string(), country: v.string() },
  returns: v.string(),
  handler: async (ctx, { name, country }) => {
    const userId = await requireOwnerAction(ctx)
    const known = bankOfAspsp(name)
    if (!known) throw new ConvexError(`Budgette ne sait pas encore lire les opérations de ${name}.`)
    const state = crypto.randomUUID()
    await ctx.runMutation(internal.banks.beginAuth, { userId, state, aspsp: { name, country }, bank: known })
    try {
      const application = await bankApi<{ redirect_urls?: string[] | null }>('GET', '/application')
      const { url } = await bankApi<{ url: string }>('POST', '/auth', {
        access: { valid_until: new Date(Date.now() + PREVIEW_CONSENT_MS).toISOString() },
        aspsp: { name, country },
        state,
        redirect_url: registeredRedirect(application.redirect_urls ?? []),
        psu_type: 'personal',
      })
      return url
    } catch (error) {
      throw readable(error)
    }
  },
})

export const beginAuth = internalMutation({
  args: { userId: v.id('users'), state: v.string(), aspsp, bank },
  returns: v.null(),
  handler: async (ctx, args) => {
    // Les autorisations abandonnées en route sont oubliées ici.
    for (const old of await ctx.db.query('bankAuths').collect()) {
      if (old.expiresAt < Date.now()) await ctx.db.delete(old._id)
    }
    await ctx.db.insert('bankAuths', { ...args, expiresAt: Date.now() + AUTH_TTL_MS })
    return null
  },
})

export const consumeAuth = internalMutation({
  args: { state: v.string() },
  returns: v.union(v.object({ userId: v.id('users'), aspsp, bank }), v.null()),
  handler: async (ctx, { state }) => {
    const auth = await ctx.db
      .query('bankAuths')
      .withIndex('by_state', (q) => q.eq('state', state))
      .unique()
    if (!auth) return null
    await ctx.db.delete(auth._id)
    return auth.expiresAt < Date.now() ? null : { userId: auth.userId, aspsp: auth.aspsp, bank: auth.bank }
  },
})

async function allTransactions(uid: string, from: string, to: string): Promise<EbTransaction[]> {
  const all: EbTransaction[] = []
  let continuation: string | undefined
  for (let page = 0; page < 50; page++) {
    const query = new URLSearchParams({ date_from: from, date_to: to, ...(continuation ? { continuation_key: continuation } : {}) })
    const response = await bankApi<{ transactions?: EbTransaction[]; continuation_key?: string | null }>(
      'GET',
      `/accounts/${encodeURIComponent(uid)}/transactions?${query}`,
    )
    all.push(...(response.transactions ?? []))
    if (!response.continuation_key || response.continuation_key === continuation) break
    continuation = response.continuation_key
  }
  return all
}

/**
 * Lit chaque compte de la session : soldes et opérations des derniers jours, bruts et convertis.
 * Un compte qui échoue garde son erreur sans empêcher la lecture des autres. Rien n'est enregistré.
 */
async function readSession(session: Omit<BankPreview, 'accounts' | 'readAt' | 'from' | 'to'>, raw: EbSessionAccount[]): Promise<BankPreview> {
  const to = today()
  const from = today(Date.now() - PREVIEW_DAYS * DAY_MS)
  const proposals = sessionAccounts(raw, session.bank)
  const accounts: BankPreviewAccount[] = []
  for (const [i, account] of raw.entries()) {
    const proposal = proposals[i]
    const base = { uid: account.uid, proposal, card: isCardAccount(account), raw: account }
    try {
      const { balances = [] } = await bankApi<{ balances?: EbBalance[] }>('GET', `/accounts/${encodeURIComponent(account.uid)}/balances`)
      const transactions = await allTransactions(account.uid, from, to)
      const read = readTransactions(transactions, { account: proposal.id, bank: session.bank, accountNumber: proposal.number, key: proposal.id })
      accounts.push({
        ...base,
        balances,
        closing: closingBalance(balances, to),
        transactions: transactions.map((tx, j) => ({ raw: tx, tx: read[j] })),
      })
    } catch (error) {
      accounts.push({ ...base, balances: [], transactions: [], error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { ...session, readAt: new Date().toISOString(), from, to, accounts }
}

/** Retour de la banque (`?code=…&state=…`) : ouvre la session et lit ses comptes, sans rien enregistrer. */
export const complete = action({
  args: { code: v.string(), state: v.string() },
  // Réponses brutes de la banque, gardées telles quelles pour les vérifier : type `BankPreview`.
  returns: v.any(),
  handler: async (ctx, { code, state }): Promise<BankPreview> => {
    const userId = await requireOwnerAction(ctx)
    const auth: { userId: Id<'users'>; aspsp: BankPreview['aspsp']; bank: Bank } | null = await ctx.runMutation(
      internal.banks.consumeAuth,
      { state },
    )
    if (!auth || auth.userId !== userId) throw new ConvexError("Cette autorisation bancaire n'est plus valable : recommencer.")
    try {
      const session = await bankApi<{ session_id: string; accounts?: EbSessionAccount[]; access?: { valid_until?: string } }>(
        'POST',
        '/sessions',
        { code },
      )
      const opened = {
        sessionId: session.session_id,
        aspsp: auth.aspsp,
        bank: auth.bank,
        validUntil: session.access?.valid_until ?? new Date(Date.now() + PREVIEW_CONSENT_MS).toISOString(),
      }
      const raw = session.accounts ?? []
      const proposals = sessionAccounts(raw, auth.bank)
      await ctx.runMutation(internal.banks.saveLink, {
        userId,
        ...opened,
        accounts: raw.map((a, i) => ({ uid: a.uid, number: proposals[i].number, card: isCardAccount(a) })),
      })
      return await readSession(opened, raw)
    } catch (error) {
      throw readable(error)
    }
  },
})

const linkAccount = v.object({ uid: v.string(), number: v.optional(v.string()), card: v.boolean() })

/** Garde la session ouverte : elle remplace l'accès précédent à la même banque. */
export const saveLink = internalMutation({
  args: { userId: v.id('users'), sessionId: v.string(), aspsp, bank, validUntil: v.string(), accounts: v.array(linkAccount) },
  returns: v.null(),
  handler: async (ctx, { userId, ...link }) => {
    const previous = await ctx.db
      .query('bankLinks')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    for (const old of previous) if (old.bank === link.bank) await ctx.db.delete(old._id)
    await ctx.db.insert('bankLinks', { userId, ...link })
    return null
  },
})

export const forgetLink = internalMutation({
  args: { userId: v.id('users'), sessionId: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, sessionId }) => {
    const links = await ctx.db
      .query('bankLinks')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    for (const l of links) if (l.sessionId === sessionId) await ctx.db.delete(l._id)
    return null
  },
})

/** Relit une session encore ouverte, avec les comptes de la première lecture. */
export const reread = action({
  args: { sessionId: v.string(), aspsp, bank, validUntil: v.string(), accounts: v.array(v.any()) },
  returns: v.any(),
  handler: async (ctx, { accounts, ...session }): Promise<BankPreview> => {
    await requireOwnerAction(ctx)
    return await readSession(session, accounts as EbSessionAccount[])
  },
})

/** Rend l'accès à la banque avant son expiration. */
export const close = action({
  args: { sessionId: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const userId = await requireOwnerAction(ctx)
    try {
      await bankApi('DELETE', `/sessions/${encodeURIComponent(sessionId)}`)
    } catch (error) {
      throw readable(error)
    }
    await ctx.runMutation(internal.banks.forgetLink, { userId, sessionId })
    return null
  },
})

/** Opération telle que le navigateur la lit : `id` côté domaine, `txId` en base. */
const { txId: _txId, ...transactionInput } = transactionFields
const transaction = v.object({ id: v.string(), ...transactionInput })

const syncTarget = v.object({
  account: v.string(),
  bank,
  syncFrom: v.optional(v.string()),
  sessionId: v.string(),
  uid: v.string(),
  key: v.string(),
  number: v.string(),
  lastSynced: v.optional(v.string()),
})

/**
 * Compte déclaré et compte de la banque qui lui répond : même banque, même numéro, dans la
 * session gardée. Lève une erreur lisible quand le rattachement est impossible.
 */
export const target = internalQuery({
  args: { userId: v.id('users'), account: v.string() },
  returns: syncTarget,
  handler: (ctx, { userId, account }) => findTarget(ctx, userId, account),
})

async function findTarget(ctx: QueryCtx, userId: Id<'users'>, id: string): Promise<Infer<typeof syncTarget>> {
  const account = (await settingsDoc(ctx, userId))?.accounts?.find((a) => a.id === id)
  if (!account) throw new ConvexError('Compte introuvable.')
  if (!hasConnector(account)) throw new ConvexError(`« ${account.name} » n'a pas de connecteur bancaire.`)
  const link = (
    await ctx.db
      .query('bankLinks')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
  ).find((l) => l.bank === account.bank)
  if (!link) throw new ConvexError("Sa banque n'est pas reliée : la lire d'abord dans Réglages → Données.")
  if (link.validUntil < new Date().toISOString()) throw new ConvexError("L'accès à la banque a expiré : la relire.")
  const found = link.accounts.find((a) => !a.card && sameNumber(a.number, account.number))
  if (!found?.number) throw new ConvexError(`La banque n'a pas de compte n° ${account.number ?? '(inconnu)'}.`)
  const key = bankAccountKey(account.bank, found.number)
  const prefix = `eb:${key}:`
  const synced = await ctx.db
    .query('transactions')
    .withIndex('by_user_txId', (q) => q.eq('userId', userId).gte('txId', prefix).lt('txId', `${prefix}\uffff`))
    .collect()
  const lastSynced = synced.reduce<string | undefined>((max, t) => (!max || t.bookedOn > max ? t.bookedOn : max), undefined)
  return {
    account: account.id,
    bank: account.bank,
    syncFrom: account.syncFrom,
    sessionId: link.sessionId,
    uid: found.uid,
    key,
    number: found.number,
    lastSynced,
  }
}

/**
 * Bascule le compte sur la banque au jour de son dernier relevé (`switchDate`) : avant, ses
 * relevés ; ce jour-là et après, la banque seule. Écrite ici plutôt que par le navigateur, pour
 * que la synchronisation qui suit la lise aussitôt. Une bascule déjà faite n'est pas déplacée.
 */
export const switchToBank = mutation({
  args: { account: v.string() },
  returns: v.string(),
  handler: async (ctx, { account }) => {
    const userId = await requireOwner(ctx)
    const found = await findTarget(ctx, userId, account)
    if (found.syncFrom) return found.syncFrom
    const transactions = await ctx.db
      .query('transactions')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect()
    let from: string
    try {
      from = switchDate(account, transactions.map(toDomain), today())
    } catch (error) {
      throw readable(error)
    }
    const doc = await settingsDoc(ctx, userId)
    if (!doc?.accounts) throw new ConvexError('Compte introuvable.')
    await ctx.db.patch(doc._id, { accounts: doc.accounts.map((a) => (a.id === account ? { ...a, syncFrom: from } : a)) })
    return from
  },
})

/**
 * Lit le compte à la banque et enregistre ses opérations comptabilisées à partir de la date de
 * bascule, avec son solde. Une opération déjà reçue est mise à jour, jamais doublée.
 */
export const sync = action({
  args: { account: v.string() },
  returns: v.object({ added: v.number(), read: v.number() }),
  handler: async (ctx, { account }): Promise<{ added: number; read: number }> => {
    const userId = await requireOwnerAction(ctx)
    const found = await ctx.runQuery(internal.banks.target, { userId, account })
    const { syncFrom } = found
    if (!syncFrom) throw new ConvexError("Choisir d'abord la date de bascule du compte.")
    await ctx.runMutation(internal.banks.beginRead, { userId, sessionId: found.sessionId, uid: found.uid })
    try {
      const raw = await allTransactions(found.uid, syncStart(syncFrom, found.lastSynced), today())
      const { balances = [] } = await bankApi<{ balances?: EbBalance[] }>('GET', `/accounts/${encodeURIComponent(found.uid)}/balances`)
      const transactions = toTransactions(raw, { account, bank: found.bank, accountNumber: found.number, key: found.key }).filter(
        (t) => t.bookedOn >= syncFrom,
      )
      const closing = closingBalance(balances, today())
      const added: number = await ctx.runMutation(internal.banks.saveSync, {
        userId,
        sessionId: found.sessionId,
        uid: found.uid,
        transactions,
        closing: closing && { account, ...closing },
      })
      return { added, read: transactions.length }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await ctx.runMutation(internal.banks.syncFailed, { userId, sessionId: found.sessionId, uid: found.uid, error: message })
      throw readable(error)
    }
  },
})

/** Note la dernière synchronisation d'un compte de la session, ou son erreur. */
async function patchLinkAccount(
  ctx: MutationCtx,
  userId: Id<'users'>,
  sessionId: string,
  uid: string,
  patch: { syncedAt?: string; error?: string },
) {
  const link = (
    await ctx.db
      .query('bankLinks')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
  ).find((l) => l.sessionId === sessionId)
  if (!link) return
  await ctx.db.patch(link._id, {
    accounts: link.accounts.map((a) => {
      if (a.uid !== uid) return a
      const { error: _, ...rest } = a
      return { ...rest, ...patch }
    }),
  })
}

export const saveSync = internalMutation({
  args: {
    userId: v.id('users'),
    sessionId: v.string(),
    uid: v.string(),
    transactions: v.array(transaction),
    closing: v.optional(v.object({ account: v.string(), amount: v.number(), asOf: v.string() })),
  },
  returns: v.number(),
  handler: async (ctx, { userId, sessionId, uid, transactions, closing }) => {
    const added = await upsertTransactions(ctx, userId, transactions)
    if (closing) await setBalances(ctx, userId, [closing])
    await patchLinkAccount(ctx, userId, sessionId, uid, { syncedAt: new Date().toISOString() })
    if (added > 0) await scheduleNaming(ctx)
    return added
  },
})

const hour = (ms: number) =>
  new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })

/**
 * Note une lecture du compte à la banque, ou la refuse si elle viendrait trop tôt (`readLimit`).
 * Vérifier et noter dans la même mutation : deux appuis rapprochés ne passent pas tous les deux.
 */
export const beginRead = internalMutation({
  args: { userId: v.id('users'), sessionId: v.string(), uid: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, sessionId, uid }) => {
    const link = (
      await ctx.db
        .query('bankLinks')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect()
    ).find((l) => l.sessionId === sessionId)
    const account = link?.accounts.find((a) => a.uid === uid)
    if (!link || !account) throw new ConvexError("L'accès à la banque a changé : réessayer.")
    const now = Date.now()
    const { recent, blockedUntil } = readLimit(account.reads ?? [], now)
    if (blockedUntil) {
      const reason = recent.length >= READS_PER_DAY ? `${READS_PER_DAY} lectures en 24 heures` : 'déjà mis à jour il y a moins d’une heure'
      throw new ConvexError(`Pas de nouvelle lecture avant ${hour(blockedUntil)} : ${reason}.`)
    }
    const reads = [...recent, new Date(now).toISOString()]
    await ctx.db.patch(link._id, { accounts: link.accounts.map((a) => (a.uid === uid ? { ...a, reads } : a)) })
    return null
  },
})

export const syncFailed = internalMutation({
  args: { userId: v.id('users'), sessionId: v.string(), uid: v.string(), error: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, sessionId, uid, error }) => {
    await patchLinkAccount(ctx, userId, sessionId, uid, { error })
    return null
  },
})
