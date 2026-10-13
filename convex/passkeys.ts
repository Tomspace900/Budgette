import { getAuthUserId } from '@convex-dev/auth/server'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyRegistrationResponse,
} from '@simplewebauthn/server'
import { ConvexError, v } from 'convex/values'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { action, internalMutation, internalQuery, mutation, query } from './_generated/server'
import { allowedOrigins, ownerId, relyingParty, requireOwner } from './lib'

const CHALLENGE_TTL_MS = 5 * 60 * 1000
const kind = v.union(v.literal('registration'), v.literal('authentication'))

/** Clés d'accès du propriétaire, pour l'écran Réglages. */
export const list = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id('passkeys'),
      name: v.string(),
      createdAt: v.number(),
      lastUsedAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx) => {
    const userId = await requireOwner(ctx)
    const passkeys = await ctx.db
      .query('passkeys')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    return passkeys.map((p) => ({
      _id: p._id,
      name: p.name,
      createdAt: p._creationTime,
      lastUsedAt: p.lastUsedAt,
    }))
  },
})

export const remove = mutation({
  args: { passkeyId: v.id('passkeys') },
  returns: v.null(),
  handler: async (ctx, { passkeyId }) => {
    const userId = await requireOwner(ctx)
    const passkey = await ctx.db.get(passkeyId)
    if (passkey?.userId === userId) await ctx.db.delete(passkeyId)
    return null
  },
})

/** Étape 1 de l'ajout d'une clé : options WebAuthn pour le propriétaire connecté. */
export const beginRegistration = action({
  args: {},
  returns: v.object({ challengeId: v.id('passkeyChallenges'), options: v.string() }),
  handler: async (ctx): Promise<{ challengeId: Id<'passkeyChallenges'>; options: string }> => {
    const owner: { userId: Id<'users'>; email: string; credentialIds: string[] } | null =
      await ctx.runQuery(internal.passkeys.ownerForRegistration, {})
    if (!owner) throw new ConvexError('Accès refusé.')
    const { rpID } = relyingParty()
    const options = await generateRegistrationOptions({
      rpName: 'Budgette',
      rpID,
      userName: owner.email,
      userID: new TextEncoder().encode(owner.userId),
      attestationType: 'none',
      excludeCredentials: owner.credentialIds.map((id) => ({ id })),
      // Clé découvrable et vérification biométrique : la connexion se fait sans saisir d'identifiant.
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    })
    const challengeId: Id<'passkeyChallenges'> = await ctx.runMutation(
      internal.passkeys.storeChallenge,
      { challenge: options.challenge, kind: 'registration', userId: owner.userId },
    )
    return { challengeId, options: JSON.stringify(options) }
  },
})

/** Étape 2 : vérifie la réponse de l'appareil et enregistre la clé. */
export const finishRegistration = action({
  args: { challengeId: v.id('passkeyChallenges'), response: v.string(), name: v.string() },
  returns: v.null(),
  handler: async (ctx, { challengeId, response, name }): Promise<null> => {
    const userId = await getAuthUserId(ctx)
    const challenge: string | null = await ctx.runMutation(internal.passkeys.consumeChallenge, {
      challengeId,
      kind: 'registration',
      userId: userId ?? undefined,
    })
    if (!userId || !challenge) throw new ConvexError('La demande a expiré, recommencez.')

    const { rpID } = relyingParty()
    const { verified, registrationInfo } = await verifyRegistrationResponse({
      response: JSON.parse(response),
      expectedChallenge: challenge,
      expectedOrigin: allowedOrigins(),
      expectedRPID: rpID,
      requireUserVerification: true,
    })
    if (!verified || !registrationInfo) throw new ConvexError("La clé d'accès n'a pas pu être vérifiée.")

    const { credential } = registrationInfo
    await ctx.runMutation(internal.passkeys.save, {
      userId,
      credentialId: credential.id,
      publicKey: credential.publicKey.slice().buffer,
      counter: credential.counter,
      transports: credential.transports,
      name: name.trim().slice(0, 60) || "Clé d'accès",
    })
    return null
  },
})

/** Étape 1 de la connexion : un défi, sans savoir encore qui se connecte. */
export const beginAuthentication = action({
  args: {},
  returns: v.object({ challengeId: v.id('passkeyChallenges'), options: v.string() }),
  handler: async (ctx): Promise<{ challengeId: Id<'passkeyChallenges'>; options: string }> => {
    const { rpID } = relyingParty()
    const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' })
    const challengeId: Id<'passkeyChallenges'> = await ctx.runMutation(
      internal.passkeys.storeChallenge,
      { challenge: options.challenge, kind: 'authentication' },
    )
    return { challengeId, options: JSON.stringify(options) }
  },
})

export const ownerForRegistration = internalQuery({
  args: {},
  handler: async (ctx) => {
    const userId = await ownerId(ctx)
    if (!userId) return null
    const user = await ctx.db.get(userId)
    const passkeys = await ctx.db
      .query('passkeys')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect()
    return {
      userId,
      email: user?.email ?? 'Budgette',
      credentialIds: passkeys.map((p) => p.credentialId),
    }
  },
})

export const storeChallenge = internalMutation({
  args: { challenge: v.string(), kind, userId: v.optional(v.id('users')) },
  handler: async (ctx, args) => {
    // Ménage des défis expirés : la table reste minuscule.
    const now = Date.now()
    for (const old of await ctx.db.query('passkeyChallenges').take(100)) {
      if (old.expiresAt < now) await ctx.db.delete(old._id)
    }
    return ctx.db.insert('passkeyChallenges', { ...args, expiresAt: now + CHALLENGE_TTL_MS })
  },
})

/** Rend le défi et le supprime : il ne peut servir qu'une fois. */
export const consumeChallenge = internalMutation({
  args: { challengeId: v.id('passkeyChallenges'), kind, userId: v.optional(v.id('users')) },
  handler: async (ctx, { challengeId, kind, userId }): Promise<string | null> => {
    const row = await ctx.db.get(challengeId)
    if (!row) return null
    await ctx.db.delete(challengeId)
    const valid = row.kind === kind && row.expiresAt >= Date.now() && row.userId === userId
    return valid ? row.challenge : null
  },
})

export const byCredentialId = internalQuery({
  args: { credentialId: v.string() },
  handler: async (ctx, { credentialId }): Promise<Doc<'passkeys'> | null> =>
    ctx.db
      .query('passkeys')
      .withIndex('by_credentialId', (q) => q.eq('credentialId', credentialId))
      .unique(),
})

export const save = internalMutation({
  args: {
    userId: v.id('users'),
    credentialId: v.string(),
    publicKey: v.bytes(),
    counter: v.number(),
    transports: v.optional(v.array(v.string())),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert('passkeys', args)
  },
})

export const markUsed = internalMutation({
  args: { passkeyId: v.id('passkeys'), counter: v.number() },
  handler: async (ctx, { passkeyId, counter }) => {
    await ctx.db.patch(passkeyId, { counter, lastUsedAt: Date.now() })
  },
})
