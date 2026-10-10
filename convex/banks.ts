import { ConvexError, v } from 'convex/values'
import {
  bankOfAspsp,
  closingBalance,
  type EbAspsp,
  type EbBalance,
  type EbSessionAccount,
  type EbTransaction,
  isCardAccount,
  sessionAccounts,
  syncedPrefix,
  isSynced,
  toTransactions,
} from '../src/domain/enableBanking'
import type { Transaction } from '../src/domain/types'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import {
  type ActionCtx,
  type MutationCtx,
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from './_generated/server'
import { BankApiError, bankApi, bankApiConfigured } from './bankApi'
import { resolveDuplicates, upsertTransactions } from './flows'
import { setBalances } from './ledger'
import { allowedOrigins, firstUserId, ownerId, relyingParty, requireOwner } from './lib'
import { scheduleNaming } from './naming'
import { bank, transactionFields } from './schema'

const DAY_MS = 86_400_000
/** Durée d'accès demandée : le maximum de la banque, sans dépasser 180 jours (DSP2). */
const MAX_CONSENT_MS = 180 * DAY_MS
const DEFAULT_CONSENT_MS = 90 * DAY_MS
/** Historique demandé pour un compte que ni relevé ni synchronisation n'ont encore apporté. */
const FIRST_SYNC_DAYS = 90
/** Jours relus à chaque passage : une opération comptabilisée en retard y est rattrapée. */
const OVERLAP_DAYS = 10
/** Temps laissé pour passer par la banque avant que l'autorisation commencée ne soit oubliée. */
const AUTH_TTL_MS = 30 * 60_000

/** Compte de la banque qui est une carte (`sessionAccount`). */
const isCard = (key: string) => key.includes(':carte:')

/** Carte d'une banque reliée : marquée, ou d'avant leur reconnaissance (sans numéro, nommée carte). */
const isLinkedCard = (a: { ignored?: boolean; proposal: { id: string; name: string; number?: string } }) =>
  Boolean(a.ignored) || isCard(a.proposal.id) || (a.proposal.number === undefined && /\bcarte\b|\bcard\b/i.test(a.proposal.name))

const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10)
const daysBefore = (date: string, days: number) => today(Date.parse(`${date}T00:00:00Z`) - days * DAY_MS)

/** Adresse où la banque renvoie après l'autorisation : à déclarer dans l'application Enable Banking. */
export function redirectUrl(): string {
  return `${relyingParty().origin}/reglages/donnees`
}

const RETURN_PATH = '/reglages/donnees'
const withoutSlash = (url: string) => url.trim().replace(/\/+$/, '')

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
const linkAccount = v.object({
  uid: v.string(),
  proposal: v.object({
    id: v.string(),
    type: v.union(v.literal('current'), v.literal('savings'), v.literal('investment')),
    name: v.string(),
    number: v.optional(v.string()),
  }),
  account: v.optional(v.string()),
  from: v.optional(v.string()),
  previousKeys: v.optional(v.array(v.string())),
  ignored: v.optional(v.boolean()),
})
const link = v.object({
  id: v.id('bankLinks'),
  aspsp,
  bank,
  validUntil: v.string(),
  accounts: v.array(linkAccount),
  lastSyncAt: v.optional(v.string()),
  lastAdded: v.optional(v.number()),
  lastError: v.optional(v.string()),
  expired: v.boolean(),
})

type Link = Omit<Doc<'bankLinks'>, '_id' | '_creationTime' | 'userId' | 'sessionId' | 'expired'> & {
  id: Id<'bankLinks'>
  expired: boolean
}
type Auth = { userId: Id<'users'>; aspsp: Link['aspsp']; bank: Link['bank'] }

const toLink = (doc: Doc<'bankLinks'>): Link => ({
  id: doc._id,
  aspsp: doc.aspsp,
  bank: doc.bank,
  validUntil: doc.validUntil,
  accounts: doc.accounts,
  lastSyncAt: doc.lastSyncAt,
  lastAdded: doc.lastAdded,
  lastError: doc.lastError,
  expired: Boolean(doc.expired) || doc.validUntil < new Date().toISOString(),
})

/** Configuration et banques reliées, pour Réglages → Données. La clé n'est jamais renvoyée. */
export const status = query({
  args: {},
  returns: v.object({ configured: v.boolean(), redirectUrl: v.string(), links: v.array(link) }),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const links = await ctx.db
      .query('bankLinks')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    return { configured: bankApiConfigured(), redirectUrl: redirectUrl(), links: links.map(toLink) }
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
  returns: v.array(v.object({ name: v.string(), country: v.string(), bank, maxValidity: v.optional(v.number()), beta: v.boolean() })),
  handler: async (ctx) => {
    await requireOwnerAction(ctx)
    try {
      const response = await bankApi<{ aspsps: EbAspsp[] } | EbAspsp[]>('GET', '/aspsps?country=FR&psu_type=personal')
      const list = Array.isArray(response) ? response : response.aspsps
      return list
        .flatMap((a) => {
          const known = bankOfAspsp(a.name)
          return known
            ? [{ name: a.name, country: a.country, bank: known, maxValidity: a.maximum_consent_validity ?? undefined, beta: Boolean(a.beta) }]
            : []
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
    } catch (error) {
      throw readable(error)
    }
  },
})

/** Commence l'autorisation : renvoie l'adresse de la banque, où le navigateur part s'authentifier. */
export const start = action({
  args: { name: v.string(), country: v.string(), maxValidity: v.optional(v.number()) },
  returns: v.string(),
  handler: async (ctx, { name, country, maxValidity }) => {
    const userId = await requireOwnerAction(ctx)
    const known = bankOfAspsp(name)
    if (!known) throw new ConvexError(`Budgette ne sait pas encore lire les opérations de ${name}.`)
    const state = crypto.randomUUID()
    await ctx.runMutation(internal.banks.beginAuth, { userId, state, aspsp: { name, country }, bank: known })
    try {
      // Renouvellement : la durée maximale de la banque est relue.
      const max =
        maxValidity ??
        (await bankApi<{ aspsps: EbAspsp[] } | EbAspsp[]>('GET', `/aspsps?country=${encodeURIComponent(country)}&psu_type=personal`)
          .then((r) => (Array.isArray(r) ? r : r.aspsps).find((a) => a.name === name)?.maximum_consent_validity ?? undefined)
          .catch(() => undefined))
      const consentMs = Math.min(max ? max * 1000 : DEFAULT_CONSENT_MS, MAX_CONSENT_MS)
      const application = await bankApi<{ redirect_urls?: string[] | null }>('GET', '/application')
      const { url } = await bankApi<{ url: string }>('POST', '/auth', {
        access: { valid_until: new Date(Date.now() + consentMs - 60_000).toISOString() },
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

/**
 * Retour de la banque (`?code=…&state=…`) : ouvre la session et enregistre la banque reliée.
 * Ses comptes déjà rattachés lors d'un accès précédent le restent.
 */
export const complete = action({
  args: { code: v.string(), state: v.string() },
  returns: link,
  handler: async (ctx, { code, state }): Promise<Link> => {
    const userId = await requireOwnerAction(ctx)
    const auth: Auth | null = await ctx.runMutation(internal.banks.consumeAuth, { state })
    if (!auth || auth.userId !== userId) throw new ConvexError("Cette autorisation bancaire n'est plus valable : recommencer.")
    try {
      const session = await bankApi<{
        session_id: string
        accounts?: EbSessionAccount[]
        access?: { valid_until?: string }
      }>('POST', '/sessions', { code })
      const read = session.accounts ?? []
      // Une carte n'est pas lue : ses paiements arrivent déjà par le compte courant (débit immédiat).
      const accounts = sessionAccounts(read, auth.bank).map(({ id, type, name, number }, i) => ({
        uid: read[i].uid,
        proposal: { id, type, name, number },
        ...(isCardAccount(read[i]) ? { ignored: true } : {}),
      }))
      return await ctx.runMutation(internal.banks.saveLink, {
        userId,
        sessionId: session.session_id,
        aspsp: auth.aspsp,
        bank: auth.bank,
        validUntil: session.access?.valid_until ?? new Date(Date.now() + DEFAULT_CONSENT_MS).toISOString(),
        accounts,
      })
    } catch (error) {
      throw readable(error)
    }
  },
})

export const saveLink = internalMutation({
  args: {
    userId: v.id('users'),
    sessionId: v.string(),
    aspsp,
    bank,
    validUntil: v.string(),
    accounts: v.array(v.object({ uid: v.string(), proposal: linkAccount.fields.proposal, ignored: v.optional(v.boolean()) })),
  },
  returns: link,
  handler: async (ctx, { userId, accounts, ...session }) => {
    // Un nouvel accès à la même banque remplace l'ancien : rattachements et dates reprises.
    const previous = (
      await ctx.db
        .query('bankLinks')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect()
    ).filter((l) => l.aspsp.name === session.aspsp.name && l.aspsp.country === session.aspsp.country)
    const before = previous.flatMap((l) => l.accounts).filter((b) => b.account !== undefined)
    // Une carte n'a pas d'IBAN : l'ancienne (carte, ou compte sans numéro d'un accès antérieur à
    // leur reconnaissance) se retrouve quand chaque accès n'en compte qu'une.
    const newCards = accounts.filter((x) => isCard(x.proposal.id))
    const oldCards = before.filter((x) => isCard(x.proposal.id) || x.proposal.number === undefined)
    const merged = accounts.map((a) => {
      if (a.ignored) return a
      const same =
        before.find((b) => b.proposal.id === a.proposal.id) ??
        (isCard(a.proposal.id) && newCards.length === 1 && oldCards.length === 1 ? oldCards[0] : undefined)
      if (!same) return a
      const previousKeys = [...new Set([same.proposal.id, ...(same.previousKeys ?? [])])].filter((k) => k !== a.proposal.id)
      return { ...a, account: same.account, from: same.from, ...(previousKeys.length > 0 ? { previousKeys } : {}) }
    })
    for (const old of previous) await ctx.db.delete(old._id)
    const id = await ctx.db.insert('bankLinks', { userId, ...session, accounts: merged })
    return toLink((await ctx.db.get(id))!)
  },
})

/**
 * Rattache les comptes de la banque aux comptes Budgette. Un compte nouvellement rattaché est lu
 * à partir du dernier jour qu'il a déjà en base (relevés CSV compris) : le jour commun est
 * dédoublonné, les jours d'avant restent aux relevés. Un rattachement changé emporte les
 * opérations déjà lues, avec leurs annotations.
 */
export const mapAccounts = mutation({
  args: { linkId: v.id('bankLinks'), accounts: v.array(v.object({ uid: v.string(), account: v.string() })) },
  returns: v.null(),
  handler: async (ctx, { linkId, accounts: choices }) => {
    const userId = await requireOwner(ctx)
    const doc = await ctx.db.get(linkId)
    if (!doc || doc.userId !== userId) throw new ConvexError('Banque reliée introuvable.')
    const transactions = await ctx.db
      .query('transactions')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect()
    const lastDay = (account: string) =>
      transactions.reduce<string | undefined>((last, t) => (t.account === account && (!last || t.bookedOn > last) ? t.bookedOn : last), undefined)
    const allLinked = (
      await ctx.db
        .query('bankLinks')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect()
    ).flatMap((l) => l.accounts)

    const accounts = []
    const moved = new Set<string>()
    for (const a of doc.accounts) {
      const choice = choices.find((c) => c.uid === a.uid)
      if (!choice || (choice.account === a.account && a.from)) {
        accounts.push(a)
        continue
      }
      if (a.account === undefined) {
        accounts.push({ ...a, account: choice.account, from: lastDay(choice.account) ?? daysBefore(today(), FIRST_SYNC_DAYS) })
        continue
      }
      // Changement de compte : ses opérations le suivent. Celles d'avant les identifiants par
      // compte de la banque ne se reconnaissent qu'à leur ancien compte, s'il n'est qu'à lui.
      const old = a.account
      const prefixes = [a.proposal.id, ...(a.previousKeys ?? [])].map(syncedPrefix)
      if (allLinked.filter((x) => x.account === old).length === 1) prefixes.push(syncedPrefix(old))
      for (const t of transactions) {
        const prefix = prefixes.find((p) => t.txId.startsWith(p))
        if (!prefix) continue
        await renameTransaction(ctx, userId, t, `${syncedPrefix(a.proposal.id)}${t.txId.slice(prefix.length)}`, choice.account)
      }
      accounts.push({ ...a, account: choice.account })
      moved.add(choice.account)
    }
    await ctx.db.patch(linkId, { accounts })
    // Rejointes par un compte qui a ses relevés : les opérations doublées s'effacent devant eux.
    if (moved.size > 0) await resolveDuplicates(ctx, userId, [...moved])
    return null
  },
})

/** Donne à une opération son identifiant et son compte, annotations comprises. */
async function renameTransaction(
  ctx: MutationCtx,
  userId: Id<'users'>,
  doc: Doc<'transactions'>,
  txId: string,
  account: string,
): Promise<void> {
  if (txId !== doc.txId) {
    const taken = await ctx.db
      .query('transactions')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', txId))
      .unique()
    // Déjà là sous son nouvel identifiant : l'ancienne copie est en trop.
    if (taken) {
      await ctx.db.delete(doc._id)
      return
    }
    const notes = await ctx.db
      .query('annotations')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', doc.txId))
      .collect()
    for (const n of notes) await ctx.db.patch(n._id, { txId })
  }
  await ctx.db.patch(doc._id, { txId, account })
}

/** Retire une banque reliée : ses opérations restent, l'accès est rendu à la banque. */
export const remove = mutation({
  args: { linkId: v.id('bankLinks') },
  returns: v.null(),
  handler: async (ctx, { linkId }) => {
    const userId = await requireOwner(ctx)
    const doc = await ctx.db.get(linkId)
    if (!doc || doc.userId !== userId) return null
    await ctx.db.delete(linkId)
    await ctx.scheduler.runAfter(0, internal.banks.closeSession, { sessionId: doc.sessionId })
    return null
  },
})

export const closeSession = internalAction({
  args: { sessionId: v.string() },
  returns: v.null(),
  handler: async (_ctx, { sessionId }) => {
    // Sans réponse, l'accès finit de toute façon à sa date d'expiration.
    await bankApi('DELETE', `/sessions/${encodeURIComponent(sessionId)}`).catch(() => undefined)
    return null
  },
})

export const linksOf = internalQuery({
  args: { userId: v.id('users') },
  returns: v.array(v.object({ ...link.fields, sessionId: v.string() })),
  handler: async (ctx, { userId }) =>
    (
      await ctx.db
        .query('bankLinks')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect()
    ).map((doc) => ({ ...toLink(doc), sessionId: doc.sessionId })),
})

const { txId: _txId, ...transactionInput } = transactionFields

export const storeSync = internalMutation({
  args: {
    userId: v.id('users'),
    linkId: v.id('bankLinks'),
    transactions: v.array(v.object({ id: v.string(), ...transactionInput })),
    /** Anciens identifiants possibles de chaque opération reçue : elle les reprend plutôt que de doubler. */
    renames: v.optional(v.array(v.object({ to: v.string(), from: v.array(v.string()) }))),
    balances: v.array(v.object({ account: v.string(), amount: v.number(), asOf: v.string() })),
    error: v.optional(v.string()),
    expired: v.optional(v.boolean()),
  },
  returns: v.number(),
  handler: async (ctx, { userId, linkId, transactions, renames = [], balances, error, expired }) => {
    if (renames.length > 0) {
      const docs = await ctx.db
        .query('transactions')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId))
        .collect()
      const byId = new Map(docs.map((d) => [d.txId, d]))
      const accountOf = new Map(transactions.map((t) => [t.id, t.account]))
      for (const { to, from } of renames) {
        if (byId.has(to)) continue
        const old = from.map((id) => byId.get(id)).find((d) => d !== undefined)
        if (!old) continue
        await renameTransaction(ctx, userId, old, to, accountOf.get(to) ?? old.account)
        byId.delete(old.txId)
        byId.set(to, old)
      }
    }
    const added = await upsertTransactions(ctx, userId, transactions, { otherSource: true })
    await setBalances(ctx, userId, balances)
    if (await ctx.db.get(linkId)) {
      await ctx.db.patch(linkId, {
        lastSyncAt: new Date().toISOString(),
        lastAdded: added,
        lastError: error,
        ...(expired ? { expired: true } : {}),
      })
    }
    // Comme après un import : les opérations que les règles classent d'emblée sont nommées.
    if (added > 0) await scheduleNaming(ctx)
    return added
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

/** Lit les comptes rattachés de chaque banque encore accessible, et enregistre ce qui est nouveau. */
async function syncLinks(ctx: ActionCtx, userId: Id<'users'>): Promise<{ added: number; errors: string[] }> {
  const links: (Link & { sessionId: string })[] = await ctx.runQuery(internal.banks.linksOf, { userId })
  let added = 0
  const errors: string[] = []
  for (const l of links) {
    // Une carte rattachée par une version précédente : ses opérations doublaient le compte courant.
    // Retirées après la lecture du compte courant, pour que leurs annotations y trouvent leur double.
    const cards = l.accounts.filter((a) => a.account !== undefined && isLinkedCard(a))
    const dropCards = async () => {
      for (const a of cards) await ctx.runMutation(internal.banks.ignoreCard, { userId, linkId: l.id, uid: a.uid })
    }
    const mapped = l.accounts.filter((a) => a.account !== undefined && !isLinkedCard(a))
    if (l.expired || mapped.length === 0) {
      await dropCards()
      continue
    }
    const transactions: Transaction[] = []
    const balances: { account: string; amount: number; asOf: string }[] = []
    const renames: { to: string; from: string[] }[] = []
    let failure: BankApiError | Error | undefined
    try {
      for (const a of mapped) {
        const account = a.account!
        const since = l.lastSyncAt ? daysBefore(l.lastSyncAt.slice(0, 10), OVERLAP_DAYS) : undefined
        const from = [a.from ?? daysBefore(today(), FIRST_SYNC_DAYS), since].filter((d): d is string => d !== undefined).sort().at(-1)!
        const raw = await allTransactions(a.uid, from, today())
        const read = toTransactions(raw, { account, bank: l.bank, accountNumber: a.proposal.number, key: a.proposal.id })
        transactions.push(...read)
        const keys = [account, ...(a.previousKeys ?? [])].filter((k) => k !== a.proposal.id)
        if (keys.length > 0) {
          const prefix = syncedPrefix(a.proposal.id)
          for (const t of read) renames.push({ to: t.id, from: keys.map((k) => `${syncedPrefix(k)}${t.id.slice(prefix.length)}`) })
        }
        // Le solde d'une carte n'est pas celui du compte courant auquel elle se rattache ; une
        // carte reliée avant d'être reconnue se voit à son absence de numéro.
        const card =
          isCard(a.proposal.id) ||
          (a.proposal.number === undefined && mapped.some((b) => b !== a && b.account === account && b.proposal.number !== undefined))
        if (card) continue
        const { balances: amounts = [] } = await bankApi<{ balances?: EbBalance[] }>('GET', `/accounts/${encodeURIComponent(a.uid)}/balances`)
        const closing = closingBalance(amounts, today())
        if (closing) balances.push({ account, ...closing })
      }
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error))
    }
    // Ce qui a été lu avant une erreur est gardé : le passage suivant reprend le reste.
    const stored: number = await ctx.runMutation(internal.banks.storeSync, {
      userId,
      linkId: l.id,
      transactions,
      renames,
      balances,
      error: failure?.message,
      expired: failure instanceof BankApiError && failure.expired,
    })
    added += stored
    await dropCards()
    if (failure) errors.push(`${l.aspsp.name} : ${failure.message}`)
  }
  return { added, errors }
}

/** Synchronisation demandée depuis l'app. */
export const sync = action({
  args: {},
  returns: v.object({ added: v.number(), errors: v.array(v.string()) }),
  handler: async (ctx) => syncLinks(ctx, await requireOwnerAction(ctx)),
})

export const firstUser = internalQuery({
  args: {},
  returns: v.union(v.id('users'), v.null()),
  handler: (ctx) => firstUserId(ctx),
})

/** Synchronisation de fond (`crons.ts`). */
export const syncAll = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (!bankApiConfigured()) return null
    const userId = await ctx.runQuery(internal.banks.firstUser, {})
    if (userId) await syncLinks(ctx, userId)
    return null
  },
})

/**
 * Cesse de lire une carte et retire les opérations déjà lues par elle : ses paiements sont aussi
 * dans le compte courant. Une annotation passe à l'opération du compte courant de même jour et de
 * même montant ; sans elle, elle reste en attente, intacte.
 */
export const ignoreCard = internalMutation({
  args: { userId: v.id('users'), linkId: v.id('bankLinks'), uid: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, linkId, uid }) => {
    const doc = await ctx.db.get(linkId)
    const card = doc?.accounts.find((a) => a.uid === uid)
    if (!doc || !card) return null
    const others = doc.accounts.filter((a) => a.uid !== uid && a.account !== undefined)
    const allLinked = (
      await ctx.db
        .query('bankLinks')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect()
    ).flatMap((l) => l.accounts)
    const prefixes = [card.proposal.id, ...(card.previousKeys ?? [])].map(syncedPrefix)
    if (card.account && allLinked.filter((x) => x.account === card.account).length === 1) prefixes.push(syncedPrefix(card.account))
    const docs = await ctx.db
      .query('transactions')
      .withIndex('by_user_txId', (q) => q.eq('userId', userId))
      .collect()
    const targets = docs.filter((t) => others.some((o) => o.account === t.account) && isSynced(t.txId))
    for (const t of docs) {
      if (!prefixes.some((p) => t.txId.startsWith(p))) continue
      const notes = await ctx.db
        .query('annotations')
        .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', t.txId))
        .collect()
      if (notes.length > 0) {
        const twin = targets.find((x) => x.bookedOn === t.bookedOn && x.amount === t.amount)
        const free =
          twin &&
          !(await ctx.db
            .query('annotations')
            .withIndex('by_user_txId', (q) => q.eq('userId', userId).eq('txId', twin.txId))
            .first())
        if (twin && free) for (const n of notes) await ctx.db.patch(n._id, { txId: twin.txId })
      }
      await ctx.db.delete(t._id)
    }
    await ctx.db.patch(linkId, {
      accounts: doc.accounts.map((a) => (a.uid === uid ? { uid: a.uid, proposal: a.proposal, ignored: true } : a)),
    })
    return null
  },
})

/**
 * Diagnostic : ce que la banque renvoie pour chaque compte relié, à lancer depuis un terminal
 * (`pnpm exec convex run banks:inspect --prod`). Chaque compte coûte deux lectures de fond.
 */
export const inspect = internalAction({
  args: { days: v.optional(v.number()), limit: v.optional(v.number()) },
  returns: v.any(),
  handler: async (ctx, { days = 30, limit = 5 }) => {
    const userId = await ctx.runQuery(internal.banks.firstUser, {})
    if (!userId) return null
    const links: (Link & { sessionId: string })[] = await ctx.runQuery(internal.banks.linksOf, { userId })
    const failed = (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) })
    const result = []
    for (const l of links) {
      const accounts = []
      for (const a of l.accounts) {
        const uid = encodeURIComponent(a.uid)
        accounts.push({
          proposal: a.proposal,
          account: a.account,
          from: a.from,
          details: await bankApi('GET', `/accounts/${uid}/details`).catch(failed),
          sample: await allTransactions(a.uid, daysBefore(today(), days), today())
            .then((list) => list.slice(0, limit))
            .catch(failed),
        })
      }
      result.push({ bank: l.aspsp.name, validUntil: l.validUntil, expired: l.expired, lastError: l.lastError, accounts })
    }
    return result
  },
})
