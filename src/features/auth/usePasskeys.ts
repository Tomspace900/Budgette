import { useAuthActions } from '@convex-dev/auth/react'
import { startAuthentication, startRegistration } from '@simplewebauthn/browser'
import { useAction } from 'convex/react'
import { ConvexError } from 'convex/values'
import { api } from '../../../convex/_generated/api'

/** Nom proposé pour la clé, d'après l'appareil utilisé. */
function deviceName(): string {
  const ua = navigator.userAgent
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Mac/.test(ua)) return 'Mac'
  if (/Windows/.test(ua)) return 'PC Windows'
  return 'Cet appareil'
}

/** Message lisible pour une erreur de connexion ou de clé d'accès. */
export function authErrorMessage(error: unknown): string {
  if (error instanceof ConvexError && typeof error.data === 'string') return error.data
  if (error instanceof Error) {
    // L'utilisateur a fermé la fenêtre du système ou laissé passer le délai.
    if (error.name === 'NotAllowedError') return 'Demande annulée.'
    if (error.name === 'InvalidStateError') return "Cet appareil a déjà une clé d'accès pour Budgette."
    if (/InvalidSecret|InvalidAccountId/.test(error.message)) return 'E-mail ou mot de passe incorrect.'
    if (/inscriptions sont fermées/.test(error.message)) return 'Ce budget a déjà un propriétaire.'
    if (/Invalid password/.test(error.message)) return 'Le mot de passe doit faire au moins 8 caractères.'
  }
  return "La connexion a échoué. Réessayez."
}

export function usePasskeys() {
  const { signIn } = useAuthActions()
  const beginRegistration = useAction(api.passkeys.beginRegistration)
  const finishRegistration = useAction(api.passkeys.finishRegistration)
  const beginAuthentication = useAction(api.passkeys.beginAuthentication)

  return {
    /** Crée une clé d'accès sur cet appareil pour le compte connecté. */
    add: async () => {
      const { challengeId, options } = await beginRegistration()
      const response = await startRegistration({ optionsJSON: JSON.parse(options) })
      await finishRegistration({ challengeId, response: JSON.stringify(response), name: deviceName() })
    },
    /** Connexion par empreinte, visage ou code de l'appareil. */
    signIn: async () => {
      const { challengeId, options } = await beginAuthentication()
      const response = await startAuthentication({ optionsJSON: JSON.parse(options) })
      await signIn('passkey', { challengeId, response: JSON.stringify(response) })
    },
  }
}
