import { ConvexError, v } from 'convex/values'
import {
  type BankPreview,
  type BankPreviewAccount,
  bankOfAspsp,
  closingBalance,
  type EbAspsp,
  type EbBalance,
  type EbSessionAccount,
  type EbTransaction,
  isCardAccount,
  readTransactions,
  sessionAccounts,
} from '../src/domain/enableBanking'
import type { Bank } from '../src/domain/types'
import { internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { type ActionCtx, action, internalMutation, internalQuery, query } from './_generated/server'
import { BankApiError, bankApi, bankApiConfigured } from './bankApi'
import { allowedOrigins, ownerId, relyingParty, requireOwner } from './lib'
import { bank } from './schema'

/*
 * Banque reliée par Enable Banking, première étape : lire sans rien enregistrer. Les comptes,
 * soldes et opérations reçus sont renvoyés au navigateur qui les affiche ; aucune opération,
 * aucun compte ni aucune session n'est écrit en base. Seule l'autorisation en cours (`bankAuths`)
 * y passe le temps de l'aller-retour chez la banque.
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

/** Configuration, pour Réglages → Données. La clé n'est jamais renvoyée. */
export const status = query({
  args: {},
  returns: v.object({ configured: v.boolean(), redirectUrl: v.string() }),
  handler: async (ctx) => {
    await requireOwner(ctx)
    return { configured: bankApiConfigured(), redirectUrl: redirectUrl() }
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
      return await readSession(
        {
          sessionId: session.session_id,
          aspsp: auth.aspsp,
          bank: auth.bank,
          validUntil: session.access?.valid_until ?? new Date(Date.now() + PREVIEW_CONSENT_MS).toISOString(),
        },
        session.accounts ?? [],
      )
    } catch (error) {
      throw readable(error)
    }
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
    await requireOwnerAction(ctx)
    try {
      await bankApi('DELETE', `/sessions/${encodeURIComponent(sessionId)}`)
    } catch (error) {
      throw readable(error)
    }
    return null
  },
})
