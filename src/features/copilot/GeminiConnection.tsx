import { useAction, useQuery } from 'convex/react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { api } from '../../../convex/_generated/api'
import { AiLoader } from './AiLoader'
import { errorMessage } from './errors'

/** État de la clé Gemini sur le serveur, et test de la connexion. */
export function GeminiConnection() {
  const status = useQuery(api.ai.status)
  const test = useAction(api.ai.test)
  const [result, setResult] = useState<{ ok: boolean; message: string } | 'testing' | null>(null)
  const allowNewCategories = useAi((s) => s.allowNewCategories)
  const setAllowNewCategories = useAi((s) => s.setAllowNewCategories)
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
              Tester la connexion
            </Button>
            {result === 'testing' && <AiLoader />}
            {result && result !== 'testing' && (
              <p role="status" className={cn('text-xs', result.ok ? 'text-gain' : 'text-loss')}>
                {result.message}
              </p>
            )}
          </div>
          <label className="mt-3 flex items-center gap-2.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={allowNewCategories}
              onChange={(e) => setAllowNewCategories(e.target.checked)}
              className="accent-foreground"
            />
            Le classement automatique peut proposer de nouvelles catégories (au moins deux opérations chacune)
          </label>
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
