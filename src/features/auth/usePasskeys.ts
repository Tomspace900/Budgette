import { useAuthActions } from '@convex-dev/auth/react'
import { startAuthentication, startRegistration } from '@simplewebauthn/browser'
import { useAction } from 'convex/react'
import { ConvexError } from 'convex/values'
import { useEffect, useRef } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'

const PASSWORD_HERE = 'budgette-password-sign-in'

/**
 * Cet appareil s'est connecté par mot de passe et n'a pas encore créé de clé. Les clés d'accès ne
 * passent pas d'un écosystème à l'autre (une clé du trousseau iCloud n'existe pas sur Android) :
 * chaque appareil doit créer la sienne.
 */
export function wantsDevicePasskey(): boolean {
  try {
    return localStorage.getItem(PASSWORD_HERE) === '1'
  } catch {
    return false
  }
}

function setWantsDevicePasskey(on: boolean) {
  try {
    if (on) localStorage.setItem(PASSWORD_HERE, '1')
    else localStorage.removeItem(PASSWORD_HERE)
  } catch {
    // Stockage indisponible : la proposition ne reviendra simplement pas.
  }
}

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
    // Le domaine ouvert n'est pas celui que déclare SITE_URL sur le déploiement Convex.
    if (error.name === 'SecurityError') return `Clé d'accès refusée pour ${location.hostname} : SITE_URL ne correspond pas.`
    if (/InvalidSecret|InvalidAccountId/.test(error.message)) return 'E-mail ou mot de passe incorrect.'
    if (/inscriptions sont fermées/.test(error.message)) return 'Ce budget a déjà un propriétaire.'
    if (/Invalid password/.test(error.message)) return 'Le mot de passe doit faire au moins 8 caractères.'
  }
  const detail = error instanceof Error ? ` (${error.name} : ${error.message})` : ''
  return `La connexion a échoué. Réessayez.${detail}`
}

interface Challenge {
  challengeId: Id<'passkeyChallenges'>
  options: string
}

/** Le serveur garde un défi 5 minutes : on le renouvelle avant. */
const FRESH_MS = 4 * 60 * 1000

/**
 * Défi demandé avant l'appui. Safari n'ouvre la fenêtre biométrique que si l'appel WebAuthn suit
 * le geste de près ; un aller-retour Convex entre les deux lui fait rejeter la demande
 * (`NotAllowedError`), alors que Chrome sur ordinateur laisse passer.
 */
function usePreparedChallenge(begin: () => Promise<Challenge>, enabled: boolean) {
  const ready = useRef<(Challenge & { at: number }) | null>(null)
  const beginRef = useRef(begin)
  useEffect(() => {
    beginRef.current = begin
  })

  const prepare = () => {
    ready.current = null
    beginRef
      .current()
      .then((challenge) => {
        ready.current = { ...challenge, at: Date.now() }
      })
      .catch(() => {
        // Pas de défi d'avance : il sera demandé à l'appui.
      })
  }

  useEffect(() => {
    if (!enabled) return
    prepare()
    const timer = setInterval(prepare, FRESH_MS)
    return () => {
      clearInterval(timer)
    }
  }, [enabled])

  /** Le défi prêt, sans attente ; sinon `null`. Un défi ne sert qu'une fois : le suivant est demandé. */
  return (): Challenge | null => {
    const current = ready.current
    if (enabled) prepare()
    return current && Date.now() - current.at < FRESH_MS ? current : null
  }
}

/** `prepare` demande le défi d'avance pour l'action que l'écran propose. */
export function usePasskeys(prepare?: 'registration' | 'authentication') {
  const { signIn } = useAuthActions()
  const beginRegistration = useAction(api.passkeys.beginRegistration)
  const finishRegistration = useAction(api.passkeys.finishRegistration)
  const beginAuthentication = useAction(api.passkeys.beginAuthentication)
  const preparedRegistration = usePreparedChallenge(() => beginRegistration(), prepare === 'registration')
  const preparedAuthentication = usePreparedChallenge(() => beginAuthentication(), prepare === 'authentication')

  return {
    /** Crée une clé d'accès sur cet appareil pour le compte connecté. */
    add: async () => {
      const { challengeId, options } = preparedRegistration() ?? (await beginRegistration())
      let response
      try {
        response = await startRegistration({ optionsJSON: JSON.parse(options) })
      } catch (e) {
        // L'appareil a déjà une clé pour ce compte : plus rien à lui proposer.
        if (e instanceof Error && e.name === 'InvalidStateError') setWantsDevicePasskey(false)
        throw e
      }
      await finishRegistration({ challengeId, response: JSON.stringify(response), name: deviceName() })
      setWantsDevicePasskey(false)
    },
    /** Connexion par empreinte, visage ou code de l'appareil. */
    signIn: async () => {
      const { challengeId, options } = preparedAuthentication() ?? (await beginAuthentication())
      const response = await startAuthentication({ optionsJSON: JSON.parse(options) })
      await signIn('passkey', { challengeId, response: JSON.stringify(response) })
      setWantsDevicePasskey(false)
    },
    /** Connexion par mot de passe : la création d'une clé sera proposée sur cet appareil. */
    signInWithPassword: async (params: { email: string; password: string; flow: 'signIn' | 'signUp' }) => {
      await signIn('password', params)
      setWantsDevicePasskey(true)
    },
  }
}
