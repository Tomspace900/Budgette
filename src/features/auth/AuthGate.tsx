import { useAuthActions } from '@convex-dev/auth/react'
import { browserSupportsWebAuthn } from '@simplewebauthn/browser'
import { useConvexAuth, useQuery } from 'convex/react'
import { Fingerprint, LoaderCircle, WifiOff } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { inputClass } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { api } from '../../../convex/_generated/api'
import { authErrorMessage, usePasskeys, wantsDevicePasskey } from './usePasskeys'

const PROMPT_DISMISSED = 'budgette-passkey-prompt-dismissed'

/** N'affiche l'application qu'au propriétaire connecté. */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth()
  const me = useQuery(api.users.me, isAuthenticated ? {} : 'skip')
  const needsSetup = useQuery(api.users.needsSetup, isAuthenticated ? 'skip' : {})
  const passkeys = useQuery(api.passkeys.list, me?.isOwner ? {} : 'skip')
  const { signOut } = useAuthActions()
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(PROMPT_DISMISSED) === '1'
    } catch {
      return false
    }
  })
  // Relu à chaque rendu : la connexion par mot de passe le pose sans que ce composant soit remonté.
  const [keyDone, setKeyDone] = useState(false)
  const wantsKey = !keyDone && wantsDevicePasskey()

  if (isLoading || (isAuthenticated ? me === undefined : needsSetup === undefined)) {
    return (
      <Screen>
        <Loading />
      </Screen>
    )
  }

  if (!isAuthenticated || !me) return <SignIn setup={needsSetup === true} />

  if (!me.isOwner) {
    return (
      <Screen>
        <h1 className="text-xl font-semibold tracking-tight">Accès refusé</h1>
        <p className="mt-2 max-w-xs text-sm text-muted-foreground">
          Le compte {me.email ?? 'connecté'} n'est pas le propriétaire de ce budget.
        </p>
        <Button className="mt-6" variant="secondary" onClick={() => void signOut()}>
          Se déconnecter
        </Button>
      </Screen>
    )
  }

  // Compte sans clé, ou connexion par mot de passe sur cet appareil : proposer d'y créer une clé.
  if (passkeys !== undefined && (passkeys.length === 0 || wantsKey) && !dismissed && browserSupportsWebAuthn()) {
    return (
      <PasskeyPrompt
        onDone={() => setKeyDone(true)}
        onSkip={() => {
          try {
            sessionStorage.setItem(PROMPT_DISMISSED, '1')
          } catch {
            // Sans stockage, le choix vaut pour cet affichage seulement.
          }
          setDismissed(true)
        }}
      />
    )
  }

  return children
}

function SignIn({ setup }: { setup: boolean }) {
  const passkeys = usePasskeys()
  const canUsePasskey = browserSupportsWebAuthn()
  const [withPassword, setWithPassword] = useState(setup || !canUsePasskey)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const attempt = async (run: () => Promise<unknown>) => {
    setPending(true)
    setError(null)
    try {
      await run()
    } catch (e) {
      setError(authErrorMessage(e))
      setPending(false)
    }
  }

  return (
    <Screen>
      <h1 className="text-xl font-semibold tracking-tight">Budgette</h1>
      <p className="mt-2 max-w-xs text-sm text-muted-foreground">
        {setup
          ? 'Créez votre compte. Il sera le seul à pouvoir accéder à ce budget.'
          : 'Connectez-vous pour retrouver votre budget.'}
      </p>

      {!setup && canUsePasskey && (
        <Button className="mt-6 w-64" size="lg" disabled={pending} onClick={() => attempt(passkeys.signIn)}>
          {pending && !withPassword ? <LoaderCircle className="animate-spin" /> : <Fingerprint />}
          Se connecter avec une clé d'accès
        </Button>
      )}

      {withPassword ? (
        <form
          className="mt-6 flex w-64 flex-col gap-2 text-left"
          onSubmit={(e) => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            void attempt(() =>
              passkeys.signInWithPassword({
                email: String(form.get('email')).trim().toLowerCase(),
                password: String(form.get('password')),
                flow: setup ? 'signUp' : 'signIn',
              }),
            )
          }}
        >
          <label className="text-xs text-muted-foreground">
            E-mail
            <input
              name="email"
              type="email"
              required
              autoComplete="username"
              className={cn(inputClass, 'mt-1 h-10 w-full text-foreground')}
            />
          </label>
          <label className="text-xs text-muted-foreground">
            Mot de passe
            <input
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete={setup ? 'new-password' : 'current-password'}
              className={cn(inputClass, 'mt-1 h-10 w-full text-foreground')}
            />
          </label>
          {setup && (
            <p className="text-xs text-muted-foreground">
              8 caractères minimum. Il sert de secours : au quotidien, vous utiliserez une clé
              d'accès.
            </p>
          )}
          <Button type="submit" size="lg" variant={setup ? 'default' : 'secondary'} disabled={pending} className="mt-2">
            {pending && <LoaderCircle className="animate-spin" />}
            {setup ? 'Créer mon compte' : 'Se connecter'}
          </Button>
        </form>
      ) : (
        <button
          type="button"
          className="mt-4 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
          onClick={() => setWithPassword(true)}
        >
          Utiliser le mot de passe
        </button>
      )}

      {error && (
        <p role="alert" className="mt-4 max-w-xs text-xs text-loss">
          {error}
        </p>
      )}
    </Screen>
  )
}

function PasskeyPrompt({ onSkip, onDone }: { onSkip: () => void; onDone: () => void }) {
  const passkeys = usePasskeys()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <Screen>
      <Fingerprint className="size-8 text-muted-foreground" aria-hidden />
      <h1 className="mt-4 text-xl font-semibold tracking-tight">Ajouter une clé d'accès</h1>
      <p className="mt-2 max-w-xs text-sm text-muted-foreground">
        Connectez-vous ensuite d'une empreinte ou d'un regard, sans mot de passe. La clé reste
        dans le trousseau de cet appareil.
      </p>
      <Button
        className="mt-6 w-64"
        size="lg"
        disabled={pending}
        onClick={async () => {
          setPending(true)
          setError(null)
          try {
            await passkeys.add()
            onDone()
          } catch (e) {
            // Une clé existe déjà sur cet appareil : rien à faire, on entre dans l'application.
            if (e instanceof Error && e.name === 'InvalidStateError') return onDone()
            setError(authErrorMessage(e))
            setPending(false)
          }
        }}
      >
        {pending ? <LoaderCircle className="animate-spin" /> : <Fingerprint />}
        Créer la clé d'accès
      </Button>
      <button
        type="button"
        className="mt-4 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        onClick={onSkip}
      >
        Plus tard
      </button>
      {error && (
        <p role="alert" className="mt-4 max-w-xs text-xs text-loss">
          {error}
        </p>
      )}
    </Screen>
  )
}

/** Indicateur de chargement ; hors ligne, il explique pourquoi rien n'arrive. */
export function Loading() {
  const online = useSyncExternalStore(
    (notify) => {
      window.addEventListener('online', notify)
      window.addEventListener('offline', notify)
      return () => {
        window.removeEventListener('online', notify)
        window.removeEventListener('offline', notify)
      }
    },
    () => navigator.onLine,
  )
  if (online) {
    return <LoaderCircle className="size-5 animate-spin text-muted-foreground" aria-label="Chargement" />
  }
  return (
    <>
      <WifiOff className="size-6 text-muted-foreground" aria-hidden />
      <p className="mt-3 max-w-xs text-sm text-muted-foreground">
        Pas de connexion. Budgette a besoin du réseau pour charger vos données ; elles
        s'afficheront dès son retour.
      </p>
    </>
  )
}

function Screen({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center px-6 text-center">
      <div className="flex flex-col items-center">{children}</div>
    </main>
  )
}
