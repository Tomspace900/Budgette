import { useAuthToken } from '@convex-dev/auth/react'
import { useMutation, useQuery } from 'convex/react'
import { ArrowLeft, ArrowUp, LoaderCircle, Sparkles, Square } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatMonth } from '@/domain/budgetMonth'
import { todayIso } from '@/domain/pace'
import { convexSiteUrl } from '@/lib/convex'
import { cn } from '@/lib/utils'
import { api } from '../../../convex/_generated/api'
import { errorMessage } from './errors'

const CHAT_URL = `${convexSiteUrl}/api/chat`

const STARTERS = [
  'Audite mes dépenses du mois.',
  'Repère les anomalies et les doublons.',
  'Où puis-je économiser 100 € le mois prochain ?',
]

/**
 * Conversation avec le copilote, affichée dans la barre de recherche. `question` est envoyée dès
 * qu'elle change : c'est le texte tapé dans la recherche quand il n'a rien trouvé.
 */
export function Chat({
  month,
  question,
  onBack,
}: {
  month: string
  question: { id: number; text: string } | null
  onBack: () => void
}) {
  const saved = useQuery(api.chat.list)
  const clear = useMutation(api.chat.clear)
  const token = useAuthToken()
  const [draft, setDraft] = useState('')
  // Échange en cours : la question envoyée et la réponse qui arrive, avant leur enregistrement.
  const [live, setLive] = useState<{ question: string; answer: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const busy = live !== null

  // Tant que le serveur n'a pas renvoyé l'échange enregistré, on affiche la version en cours.
  const messages = useMemo(() => {
    const history = saved ?? []
    if (!live) return history
    const hasQuestion = history.at(-1)?.role === 'user' && history.at(-1)?.text === live.question
    return [
      ...history,
      ...(hasQuestion ? [] : [{ role: 'user' as const, text: live.question }]),
      { role: 'model' as const, text: live.answer },
    ]
  }, [saved, live])

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [messages])
  useEffect(() => () => abort.current?.abort(), [])

  const send = async (text: string) => {
    const question = text.trim()
    if (!question || busy || !token) return
    setDraft('')
    setError(null)
    setLive({ question, answer: '' })
    abort.current = new AbortController()
    try {
      const response = await fetch(CHAT_URL, {
        method: 'POST',
        signal: abort.current.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ question, month, today: todayIso() }),
      })
      if (!response.ok || !response.body) throw new Error((await response.text()) || 'Le copilote est indisponible.')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        const delta = decoder.decode(value, { stream: true })
        setLive((current) => current && { ...current, answer: current.answer + delta })
      }
    } catch (e) {
      if (abort.current.signal.aborted) return
      // Le navigateur ne dit rien de plus qu'un « Failed to fetch » quand la requête n'aboutit pas.
      setError(e instanceof TypeError ? 'Le copilote est injoignable : vérifiez la connexion, puis réessayez.' : errorMessage(e))
    } finally {
      setLive(null)
    }
  }

  // Question venue de la recherche : envoyée une seule fois, même si l'effet est rejoué.
  const sentId = useRef<number | null>(null)
  useEffect(() => {
    if (!question || question.id === sentId.current || !token) return
    sentId.current = question.id
    void send(question.text)
  })

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b px-1.5">
        <Button variant="ghost" size="icon" aria-label="Revenir à la recherche" onClick={onBack}>
          <ArrowLeft />
        </Button>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <Sparkles className="size-3.5 text-ai" aria-hidden /> Copilote
          </p>
          <p className="truncate text-[11px] text-muted-foreground">
            Connaît l'état et les opérations de {formatMonth(month).toLowerCase()}
          </p>
        </div>
        {messages.length > 0 && !busy && (
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void clear()}>
            Effacer
          </Button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3" aria-live="polite">
        {messages.length === 0 ? (
          <div className="flex flex-wrap gap-2">
            {STARTERS.map((starter) => (
              <button
                key={starter}
                type="button"
                onClick={() => send(starter)}
                className="rounded-full border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-ai/50 hover:text-foreground active:scale-[0.98]"
              >
                {starter}
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {messages.map((m, i) => (
              <div
                key={i}
                className={cn(
                  'max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap',
                  m.role === 'user' ? 'ml-auto bg-secondary' : 'border border-ai/25 bg-card',
                )}
              >
                {m.text || <LoaderCircle className="size-4 animate-spin text-ai" aria-label="Réponse en cours" />}
              </div>
            ))}
            <div ref={end} />
          </div>
        )}
        {error && (
          <p role="alert" className="mt-3 text-xs text-loss">
            {error}
          </p>
        )}
      </div>

      <form
        className="flex shrink-0 items-end gap-2 border-t p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:pb-2"
        onSubmit={(e) => {
          e.preventDefault()
          void send(draft)
        }}
      >
        <textarea
          aria-label="Message au copilote"
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void send(draft)
            }
          }}
          placeholder="Posez une question sur votre mois…"
          className="max-h-40 min-h-8 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none field-sizing-content placeholder:text-muted-foreground/60"
        />
        {busy ? (
          <Button type="button" size="icon" variant="secondary" aria-label="Arrêter" onClick={() => abort.current?.abort()}>
            <Square />
          </Button>
        ) : (
          <Button type="submit" size="icon" aria-label="Envoyer" disabled={!draft.trim()} className="bg-ai text-ai-foreground hover:bg-ai/85">
            <ArrowUp />
          </Button>
        )}
      </form>
    </div>
  )
}
