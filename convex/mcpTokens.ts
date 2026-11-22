import { ConvexError, v } from 'convex/values'
import { internalMutation, mutation, query } from './_generated/server'
import { firstUserId, requireOwner } from './lib'
import { mcpScope } from './schema'

const TOKEN_PREFIX = 'bdg_'
const DISPLAY_PREFIX_LEN = 12
const LAST_USED_THROTTLE_MS = 60_000
const NAME_MAX = 80

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function generateToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return `${TOKEN_PREFIX}${toBase64Url(bytes)}`
}

/** Empreinte SHA-256 hexadécimale d'un jeton MCP (Web Crypto natif). */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Liste les jetons MCP du propriétaire, sans jamais exposer `tokenHash`. */
export const list = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id('mcpTokens'),
      name: v.string(),
      prefix: v.string(),
      scope: mcpScope,
      createdAt: v.number(),
      lastUsedAt: v.optional(v.number()),
      revokedAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const docs = await ctx.db
      .query('mcpTokens')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    return docs
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(({ _id, name, prefix, scope, createdAt, lastUsedAt, revokedAt }) => ({
        _id,
        name,
        prefix,
        scope,
        createdAt,
        ...(lastUsedAt !== undefined ? { lastUsedAt } : {}),
        ...(revokedAt !== undefined ? { revokedAt } : {}),
      }))
  },
})

/** Crée un jeton MCP ; le secret en clair est renvoyé une seule fois. */
export const create = mutation({
  args: { name: v.string(), scope: mcpScope },
  returns: v.object({
    _id: v.id('mcpTokens'),
    token: v.string(),
    prefix: v.string(),
  }),
  handler: async (ctx, { name, scope }) => {
    const userId = await requireOwner(ctx)
    const trimmed = name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
    if (!trimmed) throw new ConvexError('Le nom du jeton est requis.')

    const token = generateToken()
    const prefix = token.slice(0, DISPLAY_PREFIX_LEN)
    const tokenHash = await hashToken(token)
    const _id = await ctx.db.insert('mcpTokens', {
      userId,
      name: trimmed,
      prefix,
      tokenHash,
      scope,
      createdAt: Date.now(),
    })
    return { _id, token, prefix }
  },
})

/** Révoque un jeton MCP du propriétaire. */
export const revoke = mutation({
  args: { tokenId: v.id('mcpTokens') },
  returns: v.null(),
  handler: async (ctx, { tokenId }) => {
    const userId = await requireOwner(ctx)
    const doc = await ctx.db.get(tokenId)
    if (!doc || doc.userId !== userId) throw new ConvexError('Jeton introuvable.')
    if (doc.revokedAt === undefined) {
      await ctx.db.patch(doc._id, { revokedAt: Date.now() })
    }
    return null
  },
})

/** Vérifie un jeton MCP par son empreinte SHA-256 et met à jour `lastUsedAt` (throttlé à 60 s). */
export const verify = internalMutation({
  args: { tokenHash: v.string() },
  returns: v.union(v.object({ userId: v.id('users'), scope: mcpScope }), v.null()),
  handler: async (ctx, { tokenHash }) => {
    const doc = await ctx.db
      .query('mcpTokens')
      .withIndex('by_hash', (q) => q.eq('tokenHash', tokenHash))
      .unique()
    if (!doc || doc.revokedAt !== undefined) return null

    const owner = await firstUserId(ctx)
    if (!owner || doc.userId !== owner) return null

    const now = Date.now()
    if (doc.lastUsedAt === undefined || now - doc.lastUsedAt >= LAST_USED_THROTTLE_MS) {
      await ctx.db.patch(doc._id, { lastUsedAt: now })
    }
    return { userId: doc.userId, scope: doc.scope }
  },
})
