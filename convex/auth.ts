import { ConvexCredentials } from '@convex-dev/auth/providers/ConvexCredentials'
import { Password } from '@convex-dev/auth/providers/Password'
import { convexAuth } from '@convex-dev/auth/server'
import { verifyAuthenticationResponse } from '@simplewebauthn/server'
import { ConvexError } from 'convex/values'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import type { MutationCtx } from './_generated/server'
import { allowedOrigins, relyingParty } from './lib'

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    // Mot de passe : création du compte et accès de secours.
    Password,
    // Clé d'accès : connexion courante, par empreinte ou visage.
    ConvexCredentials({
      id: 'passkey',
      authorize: async (credentials, ctx): Promise<{ userId: Id<'users'> } | null> => {
        const { challengeId, response } = credentials
        if (typeof challengeId !== 'string' || typeof response !== 'string') return null
        const assertion = JSON.parse(response)

        const challenge: string | null = await ctx.runMutation(internal.passkeys.consumeChallenge, {
          challengeId: challengeId as Id<'passkeyChallenges'>,
          kind: 'authentication',
        })
        const passkey: Doc<'passkeys'> | null = await ctx.runQuery(
          internal.passkeys.byCredentialId,
          { credentialId: String(assertion.id) },
        )
        if (!challenge || !passkey) return null

        const { rpID } = relyingParty()
        const { verified, authenticationInfo } = await verifyAuthenticationResponse({
          response: assertion,
          expectedChallenge: challenge,
          expectedOrigin: allowedOrigins(),
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: {
            id: passkey.credentialId,
            publicKey: new Uint8Array(passkey.publicKey),
            counter: passkey.counter,
          },
        })
        if (!verified) return null
        await ctx.runMutation(internal.passkeys.markUsed, {
          passkeyId: passkey._id,
          counter: authenticationInfo.newCounter,
        })
        return { userId: passkey.userId }
      },
    }),
  ],
  callbacks: {
    // Budgette n'a qu'un utilisateur : une fois le compte créé, les inscriptions sont fermées.
    async createOrUpdateUser(ctx: MutationCtx, { existingUserId, profile }) {
      if (existingUserId) return existingUserId
      if (await ctx.db.query('users').first()) {
        throw new ConvexError('Ce budget a déjà un propriétaire : les inscriptions sont fermées.')
      }
      return ctx.db.insert('users', { email: profile.email })
    },
  },
})
