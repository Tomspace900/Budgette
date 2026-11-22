import { ConvexError, type Infer, v } from 'convex/values'
import { hasConnector, sameNumber } from '../src/domain/accounts'
import {
  bankAccountKey,
  bankSlugOf,
  closingBalance,
  consentUntil,
  uncovered,
  type EbAspsp,
  type EbBalance,
  type EbSessionAccount,
  type EbTransaction,
  isCardAccount,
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
import { type ActionCtx, action, internalAction, internalMutation, internalQuery, type MutationCtx, mutation, type QueryCtx, query } from './_generated/server'
import { BankApiError, bankApi, bankApiConfigured } from './bankApi'
import { reconcileAll, toDomain, upsertTransactions } from './flows'
import { setBalances, upsertBalanceSnapshots } from './ledger'
import { allowedOrigins, firstUserId, ownerId, relyingParty, requireOwner } from './lib'
import { scheduleNaming } from './naming'
import { bank, transactionFields } from './schema'
import { loadAccountDoc, loadAccounts } from './settings'

/*
 * Banque reliée par Enable Banking. La lecture d'une banque ouvre une session, gardée dans
 * `bankLinks` avec les numéros de ses comptes, et s'affiche sans rien écrire d'autre (aperçu).
 * Un compte déclaré se rattache au compte de la banque de même numéro ; une fois basculé (au jour
 * de son dernier relevé), la synchronisation écrit les opérations de la banque à partir de cette date.
 */

const DAY_MS = 86_400_000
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
  country: v.string(),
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
  returns: v.object({ configured: v.boolean(), links: v.array(linkSummary) }),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const links = await ctx.db
      .query('bankLinks')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    return {
      configured: bankApiConfigured(),
      links: links.map((l) => ({
        bank: l.bank,
        name: l.aspsp.name,
        country: l.aspsp.country,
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

const DEFAULT_COUNTRY = 'FR'

async function aspspsFor(country = DEFAULT_COUNTRY): Promise<EbAspsp[]> {
  const query = new URLSearchParams({ country, psu_type: 'personal' })
  const response = await bankApi<{ aspsps: EbAspsp[] } | EbAspsp[]>('GET', `/aspsps?${query}`)
  return Array.isArray(response) ? response : response.aspsps
}

/** Banques que l'API propose pour le pays donné (`FR` par défaut). */
export const available = action({
  args: { country: v.optional(v.string()) },
  returns: v.array(v.object({ name: v.string(), country: v.string(), bank, beta: v.boolean() })),
  handler: async (ctx, { country }) => {
    await requireOwnerAction(ctx)
    try {
      return (await aspspsFor(country ?? DEFAULT_COUNTRY))
        .map((a) => ({ name: a.name, country: a.country, bank: bankSlugOf(a.name), beta: Boolean(a.beta) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
    } catch (error) {
      throw readable(error)
    }
  },
})

/**
 * Commence l'autorisation, pour relier la banque ou renouveler son accès : renvoie l'adresse de la
 * banque, où le navigateur part s'authentifier. L'accès demandé est le plus long que la banque permet.
 */
export const start = action({
  args: { name: v.string(), country: v.string(), account: v.optional(v.string()) },
  returns: v.string(),
  handler: async (ctx, { name, country, account }) => {
    const userId = await requireOwnerAction(ctx)
    const bankId = bankSlugOf(name)
    const state = crypto.randomUUID()
    await ctx.runMutation(internal.banks.beginAuth, { userId, state, aspsp: { name, country }, bank: bankId, account })
    try {
      const application = await bankApi<{ redirect_urls?: string[] | null }>('GET', '/application')
      const found = (await aspspsFor(country)).find((a) => a.name === name && a.country === country)
      const { url } = await bankApi<{ url: string }>('POST', '/auth', {
        access: { valid_until: consentUntil(found?.maximum_consent_validity, Date.now()) },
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
  args: { userId: v.id('users'), state: v.string(), aspsp, bank, account: v.optional(v.string()) },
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

const pendingAuth = v.object({ userId: v.id('users'), aspsp, bank, account: v.optional(v.string()) })

/** L'autorisation commencée, retirée : elle ne sert qu'une fois, réussie ou non. */
async function takeAuth(ctx: MutationCtx, state: string): Promise<Infer<typeof pendingAuth> | null> {
  const auth = await ctx.db
    .query('bankAuths')
    .withIndex('by_state', (q) => q.eq('state', state))
    .unique()
  if (!auth) return null
  await ctx.db.delete(auth._id)
  if (auth.expiresAt < Date.now()) return null
  return { userId: auth.userId, aspsp: auth.aspsp, bank: auth.bank, account: auth.account }
}

export const consumeAuth = internalMutation({
  args: { state: v.string() },
  returns: v.union(pendingAuth, v.null()),
  handler: (ctx, { state }) => takeAuth(ctx, state),
})

async function linkOf(ctx: QueryCtx, userId: Id<'users'>, bank: Bank) {
  return (
    await ctx.db
      .query('bankLinks')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
  ).find((l) => l.bank === bank)
}

/**
 * Retour de la banque sans accès (annulé, refusé, ou sans code) : l'autorisation est oubliée, rien
 * d'autre ne change. Renvoie la banque et la fin de l'accès précédent quand il vaut encore.
 */
export const abandon = mutation({
  args: { state: v.string() },
  returns: v.union(v.object({ name: v.string(), validUntil: v.optional(v.string()) }), v.null()),
  handler: async (ctx, { state }) => {
    const userId = await requireOwner(ctx)
    const auth = await takeAuth(ctx, state)
    if (!auth || auth.userId !== userId) return null
    const link = await linkOf(ctx, userId, auth.bank)
    const live = link && link.validUntil > new Date().toISOString() ? link.validUntil : undefined
    return { name: auth.aspsp.name, validUntil: live }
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

const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' })
const quoted = (names: readonly string[]) => names.map((n) => `« ${n} »`).join(', ')

/** Rend une session à la banque. Un échec reste sans suite : la session finit d'elle-même. */
async function revoke(sessionId: string): Promise<void> {
  try {
    await bankApi('DELETE', `/sessions/${encodeURIComponent(sessionId)}`)
  } catch (error) {
    console.warn(`Session ${sessionId} non rendue : ${error instanceof Error ? error.message : String(error)}`)
  }
}

const completed = v.object({
  name: v.string(),
  validUntil: v.string(),
  /** Comptes basculés que le nouvel accès ne couvre pas, alors que l'accès précédent avait fini. */
  missing: v.array(v.string()),
  /** Compte connecté au retour : sa date de bascule et sa première lecture, ou ce qui a échoué. */
  connected: v.optional(
    v.object({ account: v.string(), from: v.optional(v.string()), added: v.optional(v.number()), error: v.optional(v.string()) }),
  ),
})

/**
 * Retour de la banque (`?code=…&state=…`) : ouvre la session et garde les numéros de ses comptes,
 * puis connecte le compte qui l'attendait. Rien n'est gardé si l'ouverture échoue, et un
 * renouvellement qui perdrait un compte connecté est refusé tant que l'accès précédent vaut.
 */
export const complete = action({
  args: { code: v.string(), state: v.string() },
  returns: completed,
  handler: async (ctx, { code, state }): Promise<Infer<typeof completed>> => {
    const userId = await requireOwnerAction(ctx)
    const auth: Infer<typeof pendingAuth> | null = await ctx.runMutation(internal.banks.consumeAuth, { state })
    if (!auth || auth.userId !== userId) throw new ConvexError("Cette autorisation bancaire n'est plus valable : recommencer.")
    let session: { session_id: string; accounts?: EbSessionAccount[]; access?: { valid_until?: string } }
    try {
      session = await bankApi('POST', '/sessions', { code })
    } catch (error) {
      throw readable(error)
    }
    const raw = session.accounts ?? []
    const proposals = sessionAccounts(raw, auth.bank, auth.aspsp.name)
    // Sans date de fin rendue, l'accès est tenu pour court : mieux vaut le renouveler trop tôt.
    const validUntil = session.access?.valid_until ?? new Date(Date.now() + DAY_MS).toISOString()
    const saved: Infer<typeof savedLink> = await ctx.runMutation(internal.banks.saveLink, {
      userId,
      sessionId: session.session_id,
      aspsp: auth.aspsp,
      bank: auth.bank,
      validUntil,
      accounts: raw.map((a, i) => ({ uid: a.uid, number: proposals[i].number, card: isCardAccount(a, auth.bank) })),
    })
    if (!saved.saved) {
      await revoke(session.session_id)
      throw new ConvexError(
        `${auth.aspsp.name} n'a pas donné accès à ${quoted(saved.missing)} : l'accès précédent reste valable jusqu'au ${day(saved.previousUntil)}.`,
      )
    }
    for (const old of saved.replaced) await revoke(old)
    const result: Infer<typeof completed> = { name: auth.aspsp.name, validUntil, missing: saved.missing }
    if (!auth.account) return result
    const account = auth.account
    try {
      const from: string = await ctx.runMutation(internal.banks.switchFor, { userId, account })
      try {
        const { added } = await syncAccount(ctx, userId, account)
        return { ...result, connected: { account, from, added } }
      } catch (error) {
        return { ...result, connected: { account, from, error: errorText(error) } }
      }
    } catch (error) {
      return { ...result, connected: { account, error: errorText(error) } }
    }
  },
})

const errorText = (error: unknown) =>
  error instanceof ConvexError && typeof error.data === 'string' ? error.data : error instanceof Error ? error.message : String(error)

const linkAccount = v.object({ uid: v.string(), number: v.optional(v.string()), card: v.boolean() })

const savedLink = v.union(
  v.object({ saved: v.literal(true), missing: v.array(v.string()), replaced: v.array(v.string()) }),
  v.object({ saved: v.literal(false), missing: v.array(v.string()), previousUntil: v.string() }),
)

/**
 * Garde la session ouverte : elle remplace l'accès précédent à la même banque, dont les sessions
 * sont renvoyées pour être rendues. Chaque compte garde ses lectures et sa dernière synchronisation :
 * la limite de la banque vaut par compte, pas par accès. Refusée quand elle ne couvre plus un compte
 * connecté que l'accès précédent, encore valable, couvre.
 */
export const saveLink = internalMutation({
  args: { userId: v.id('users'), sessionId: v.string(), aspsp, bank, validUntil: v.string(), accounts: v.array(linkAccount) },
  returns: savedLink,
  handler: async (ctx, { userId, accounts, ...link }) => {
    const previous = (
      await ctx.db
        .query('bankLinks')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect()
    ).filter((old) => old.bank === link.bank)
    const connected = (await loadAccounts(ctx, userId)).filter((a) => a.syncFrom && a.bank === link.bank)
    const missing = uncovered(connected, accounts)
    const now = new Date().toISOString()
    const live = previous.filter((old) => old.validUntil > now)
    const covered = live.flatMap((old) => old.accounts)
    const lost = missing.filter((a) => uncovered([a], covered).length === 0)
    if (lost.length > 0) return { saved: false as const, missing: lost.map((a) => a.name), previousUntil: live[0].validUntil }

    const before = previous.flatMap((old) => old.accounts)
    const kept = accounts.map((a) => {
      const same = a.number === undefined ? undefined : before.find((b) => b.number === a.number)
      return same ? { ...a, syncedAt: same.syncedAt, reads: same.reads } : a
    })
    for (const old of previous) await ctx.db.delete(old._id)
    await ctx.db.insert('bankLinks', { userId, ...link, accounts: kept })
    return {
      saved: true as const,
      missing: missing.map((a) => a.name),
      replaced: previous.map((old) => old.sessionId).filter((id) => id !== link.sessionId),
    }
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
  const accountDoc = await loadAccountDoc(ctx, userId, id)
  if (!accountDoc) throw new ConvexError('Compte introuvable.')
  const account = {
    id: accountDoc.accountId,
    bank: accountDoc.bank,
    type: accountDoc.type,
    name: accountDoc.name,
    number: accountDoc.number,
    goal: accountDoc.goal,
    syncFrom: accountDoc.syncFrom,
  }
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
  handler: async (ctx, { account }) => switchAccount(ctx, await requireOwner(ctx), account),
})

export const switchFor = internalMutation({
  args: { userId: v.id('users'), account: v.string() },
  returns: v.string(),
  handler: async (ctx, { userId, account }) => {
    const doc = await loadAccountDoc(ctx, userId, account)
    if (doc && !doc.number && hasConnector(doc)) {
      const link = await linkOf(ctx, userId, doc.bank)
      if (link && link.validUntil >= new Date().toISOString()) {
        const allAccounts = await loadAccounts(ctx, userId)
        const free = link.accounts.filter(
          (b): b is typeof b & { number: string } =>
            !b.card &&
            b.number !== undefined &&
            !allAccounts.some((a) => a.id !== account && sameNumber(a.number, b.number)),
        )
        if (free.length === 1) {
          await ctx.db.patch(doc._id, { number: free[0].number })
        }
      }
    }
    return switchAccount(ctx, userId, account)
  },
})

async function switchAccount(ctx: MutationCtx, userId: Id<'users'>, account: string): Promise<string> {
  const found = await findTarget(ctx, userId, account)
  if (found.syncFrom) return found.syncFrom
  const transactions = await ctx.db
    .query('transactions')
    .withIndex('by_user_account', (q) => q.eq('userId', userId).eq('account', account))
    .collect()
  let from: string
  try {
    from = switchDate(account, transactions.map(toDomain), today())
  } catch (error) {
    throw readable(error)
  }
  const doc = await loadAccountDoc(ctx, userId, account)
  if (!doc) throw new ConvexError('Compte introuvable.')
  await ctx.db.patch(doc._id, { syncFrom: from })
  await reconcileAll(ctx, userId, { updateSuperseded: true, updateBudgetMonths: true })
  return from
}

/** Suite de la suppression d'un compte (`ledger.removeAccount`) : efface, puis rend l'accès s'il y a lieu. */
export const purgeAccount = internalAction({
  args: { userId: v.id('users'), account: v.string(), bank },
  returns: v.null(),
  handler: async (ctx, args) => {
    const sessions: string[] = await ctx.runMutation(internal.ledger.purgeAccount, args)
    for (const id of sessions) await revoke(id)
    return null
  },
})

/**
 * Lit le compte à la banque et enregistre ses opérations comptabilisées à partir de la date de
 * bascule, avec son solde. Une opération déjà reçue est mise à jour, jamais doublée.
 */
export const sync = action({
  args: { account: v.string() },
  returns: v.object({ added: v.number(), read: v.number() }),
  handler: async (ctx, { account }): Promise<{ added: number; read: number }> => syncAccount(ctx, await requireOwnerAction(ctx), account),
})

async function syncAccount(ctx: ActionCtx, userId: Id<'users'>, account: string): Promise<{ added: number; read: number }> {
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
}

/** Comptes basculés sur la banque, à lire chaque jour. */
export const connectedAccounts = internalQuery({
  args: {},
  returns: v.union(v.object({ userId: v.id('users'), accounts: v.array(v.string()) }), v.null()),
  handler: async (ctx) => {
    const userId = await firstUserId(ctx)
    if (!userId) return null
    const accounts = await loadAccounts(ctx, userId)
    return { userId, accounts: accounts.filter((a) => a.syncFrom && hasConnector(a)).map((a) => a.id) }
  },
})

/**
 * Lecture quotidienne (`crons.ts`) de chaque compte basculé : une des quatre lectures du jour. Un
 * compte lu dans l'heure, ou dont l'accès a expiré, est laissé ; une erreur de la banque reste
 * notée sur le compte, comme pour une lecture à la main.
 */
export const syncDaily = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const connected = await ctx.runQuery(internal.banks.connectedAccounts, {})
    if (!connected) return null
    for (const account of connected.accounts) {
      try {
        await syncAccount(ctx, connected.userId, account)
      } catch (error) {
        console.warn(`Lecture quotidienne de ${account} : ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return null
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
    closing: v.optional(
      v.object({
        account: v.string(),
        amount: v.number(),
        asOf: v.string(),
        balanceType: v.optional(v.string()),
      }),
    ),
  },
  returns: v.number(),
  handler: async (ctx, { userId, sessionId, uid, transactions, closing }) => {
    const added = await upsertTransactions(ctx, userId, transactions)
    if (closing) {
      await setBalances(ctx, userId, [{ account: closing.account, amount: closing.amount, asOf: closing.asOf }])
      await upsertBalanceSnapshots(ctx, userId, [
        {
          account: closing.account,
          asOf: closing.asOf,
          amount: closing.amount,
          source: 'bank',
          ...(closing.balanceType !== undefined ? { balanceType: closing.balanceType } : {}),
        },
      ])
    }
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
