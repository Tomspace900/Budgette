import { useAction, useQuery } from 'convex/react'
import { LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { api } from '../../../convex/_generated/api'
import { errorMessage } from './errors'

/** État de la clé Gemini sur le serveur, et test de la connexion. */
export function GeminiConnection() {
  const status = useQuery(api.ai.status)
  const test = useAction(api.ai.test)
  const [result, setResult] = useState<{ ok: boolean; message: string } | 'testing' | null>(null)
  if (!status) return null

  return (
    <section className="rounded-xl border bg-card px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Connexion Gemini</h2>
        <span className={cn('text-xs', status.configured ? 'text-gain' : 'text-warn')}>
          {status.configured ? 'Configurée' : 'À configurer'}
        </span>
      </div>
      {status.configured ? (
        <>
          <p className="mt-2 text-xs text-muted-foreground">
            La clé est gardée sur le serveur et n'atteint jamais ce navigateur. Discussion :{' '}
            <span className="num text-foreground">{status.chatModel}</span> · classification :{' '}
            <span className="num text-foreground">{status.classifyModel}</span>. À chaque
            classification et à chaque message, les libellés, montants et dates du mois affiché sont
            envoyés à Google.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              disabled={result === 'testing'}
              onClick={async () => {
                setResult('testing')
                setResult(await test().catch((e) => ({ ok: false, message: errorMessage(e) })))
              }}
            >
              {result === 'testing' && <LoaderCircle className="animate-spin" />}
              Tester la connexion
            </Button>
            {result && result !== 'testing' && (
              <p role="status" className={cn('text-xs', result.ok ? 'text-gain' : 'text-loss')}>
                {result.message}
              </p>
            )}
          </div>
        </>
      ) : (
        <div className="mt-2 space-y-2 text-xs text-muted-foreground">
          <p>
            Enregistrez votre clé Google AI Studio sur le serveur, depuis un terminal ouvert dans le
            projet. Elle n'est jamais stockée dans le navigateur.
          </p>
          <pre className="num overflow-x-auto rounded-lg border bg-background px-3 py-2 text-foreground">
            pnpm exec convex env set GEMINI_API_KEY votre_cle
          </pre>
          <p>Cet écran se met à jour dès que la clé est en place.</p>
        </div>
      )}
    </section>
  )
}
