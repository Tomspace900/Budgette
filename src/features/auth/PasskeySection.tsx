import { browserSupportsWebAuthn } from '@simplewebauthn/browser'
import { useMutation, useQuery } from 'convex/react'
import { Fingerprint, Trash2 } from 'lucide-react'
import { Loader } from '@/components/Loader'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { confirm } from '@/store/confirm'
import { api } from '../../../convex/_generated/api'
import { authErrorMessage, usePasskeys } from './usePasskeys'

const day = (time: number) =>
  new Date(time).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })

/** Gestion des clés d'accès, dans l'écran Réglages. */
export function PasskeySection() {
  const list = useQuery(api.passkeys.list)
  const remove = useMutation(api.passkeys.remove)
  const passkeys = usePasskeys()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  return (
    <section>
      <h2 className="text-sm font-medium">Connexion</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Une clé d'accès par appareil, ou une seule si votre trousseau est synchronisé. Le mot de
        passe reste disponible en secours.
      </p>
      <div className="mt-2 divide-y rounded-xl border bg-card py-1">
        {list?.map((passkey) => (
          <div key={passkey._id} className="flex items-center gap-3 px-3 py-2 text-sm">
            <Fingerprint className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate">{passkey.name}</p>
              <p className="text-xs text-muted-foreground">
                Créée le {day(passkey.createdAt)}
                {passkey.lastUsedAt && ` · utilisée le ${day(passkey.lastUsedAt)}`}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Supprimer la clé ${passkey.name}`}
              className="text-muted-foreground"
              onClick={async () => {
                const confirmed = await confirm({
                  title: `Supprimer la clé d'accès « ${passkey.name} » ?`,
                  description: "Cet appareil ne pourra plus s'en servir pour se connecter.",
                  confirmLabel: 'Supprimer',
                })
                if (confirmed) void remove({ passkeyId: passkey._id })
              }}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
        {list?.length === 0 && (
          <p className="px-3 py-2 text-sm text-muted-foreground">Aucune clé d'accès pour l'instant.</p>
        )}
        <div className="flex flex-wrap items-center gap-3 px-3 py-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={pending || !browserSupportsWebAuthn()}
            onClick={async () => {
              setPending(true)
              setError(null)
              try {
                await passkeys.add()
              } catch (e) {
                setError(authErrorMessage(e))
              } finally {
                setPending(false)
              }
            }}
          >
            {pending ? <Loader /> : <Fingerprint />}
            Ajouter une clé sur cet appareil
          </Button>
          {error && (
            <p role="alert" className="text-xs text-loss">
              {error}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
