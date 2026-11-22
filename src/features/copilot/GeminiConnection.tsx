import { useAction, useQuery } from 'convex/react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { api } from '../../../convex/_generated/api'
import { AiLoader } from './AiLoader'
import { errorMessage } from './errors'

const PROVIDER_LABEL = { gemini: 'Gemini', openai: 'OpenAI' } as const
const KIND_LABEL = { chat: 'Chat', classify: 'Classement', naming: 'Nommage', test: 'Test' } as const

const timeFormat = new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

function formatDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`
}

/** État de la connexion IA sur le serveur, test des modèles et historique des 20 derniers appels. */
export function GeminiConnection() {
  const status = useQuery(api.ai.status)
  const test = useAction(api.ai.test)
  const [result, setResult] = useState<{ ok: boolean; message: string } | 'testing' | null>(null)
  const [logsOpen, setLogsOpen] = useState(false)
  const logs = useQuery(api.aiLogs.list, logsOpen ? { limit: 20 } : 'skip')
  const allowNewCategories = useAi((s) => s.allowNewCategories)
  const setAllowNewCategories = useAi((s) => s.setAllowNewCategories)
  if (!status) return null

  const providerLabel = PROVIDER_LABEL[status.provider]
  const envVar = status.provider === 'openai' ? 'AI_API_KEY' : 'GEMINI_API_KEY'

  return (
    <section className="rounded-xl border bg-card px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-medium">Connexion IA</h2>
          <span className="rounded border bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {providerLabel}
          </span>
        </div>
        <span className={cn('text-xs', status.configured ? 'text-gain' : 'text-warn')}>
          {status.configured ? 'Configurée' : 'À configurer'}
        </span>
      </div>
      {status.configured ? (
        <>
          <p className="mt-2 text-xs text-muted-foreground">
            Discussion : <span className="num text-foreground">{status.chatModel}</span> ·
            classification : <span className="num text-foreground">{status.classifyModel}</span>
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
            Le classement peut proposer de nouvelles catégories
          </label>
        </>
      ) : (
        <pre className="num mt-2 overflow-x-auto rounded-lg border bg-background px-3 py-2 text-xs">
          pnpm exec convex env set {envVar} votre_cle --prod
        </pre>
      )}

      <div className="mt-3 border-t pt-2.5">
        <button
          type="button"
          onClick={() => setLogsOpen((open) => !open)}
          aria-expanded={logsOpen}
          className="flex w-full items-center gap-1.5 text-left text-xs text-muted-foreground hover:text-foreground"
        >
          {logsOpen ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
          <span>Derniers appels</span>
        </button>
        {logsOpen && (
          <div className="mt-2">
            {logs === undefined ? (
              <p className="text-xs text-muted-foreground">Chargement…</p>
            ) : logs.length === 0 ? (
              <p className="text-xs text-muted-foreground">Aucun appel enregistré.</p>
            ) : (
              <ul className="divide-y rounded-lg border bg-background text-xs">
                {logs.map((log) => (
                  <li key={log._id} className="px-2.5 py-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="num text-muted-foreground">{timeFormat.format(log.createdAt)}</span>
                        <span className="font-medium text-foreground">{KIND_LABEL[log.kind]}</span>
                        <span className="num text-muted-foreground">{log.model}</span>
                      </div>
                      <div className="flex items-center gap-x-2.5">
                        <span className="num text-muted-foreground">{formatDuration(log.durationMs)}</span>
                        {(log.inputTokens !== undefined || log.outputTokens !== undefined) && (
                          <span className="num text-muted-foreground">
                            {log.inputTokens ?? '–'} / {log.outputTokens ?? '–'} tok
                          </span>
                        )}
                        <span className={cn('font-medium', log.status === 'ok' ? 'text-gain' : 'text-loss')}>
                          {log.status === 'ok' ? 'OK' : 'Erreur'}
                        </span>
                      </div>
                    </div>
                    {log.error && <p className="mt-0.5 break-words text-loss">{log.error}</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
