import { useAuthToken } from '@convex-dev/auth/react'
import { useMutation, useQuery } from 'convex/react'
import { ArrowUp, Sparkles, Square, SquarePen, XIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { HISTORY_MONTHS } from '@/domain/ai/context'
import { formatMonth } from '@/domain/budgetMonth'
import { todayIso } from '@/domain/pace'
import { convexSiteUrl } from '@/lib/convex'
import { setCopilotBusy } from '@/store/copilot'
import { api } from '../../../convex/_generated/api'
import { errorMessage } from './errors'
import { renderBlock } from './Blocks'
import { Markdown } from './Markdown'

const CHAT_URL = `${convexSiteUrl}/api/chat`

const STARTERS = [
  'Combien ai-je dépensé en bars ce mois-ci ?',
  'Audite mes dépenses du mois.',
  'Repère les anomalies et les doublons.',
  'Où puis-je économiser 100 € le mois prochain ?',
]

/**
 * Conversation avec le copilote, affichée dans son volet. `question` est envoyée dès qu'elle
 * change : c'est le texte tapé dans la recherche quand il n'a rien trouvé. `focus` place le
 * curseur dans le champ à l'ouverture du volet.
 */
export function Chat({
  month,
  question,
  focus,
  onClose,
}: {
  month: string
  question: { id: number; text: string } | null
  focus: boolean
  onClose: () => void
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
  const input = useRef<HTMLTextAreaElement>(null)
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
  useEffect(() => {
    if (focus) input.current?.focus()
  }, [focus])

  const send = async (text: string) => {
    const question = text.trim()
    if (!question || busy || !token) return
    setDraft('')
    setError(null)
    setLive({ question, answer: '' })
    setCopilotBusy(true)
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
      setCopilotBusy(false)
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
      <div className="flex h-12 shrink-0 items-center gap-1 px-1.5">
        <p className="flex min-w-0 flex-1 items-center gap-1.5 pl-2.5 text-sm font-medium">
          <Sparkles className="size-3.5 text-ai" aria-hidden /> Copilote
        </p>
        {messages.length > 0 && !busy && (
          <Button variant="ghost" size="icon" aria-label="Nouvelle conversation" title="Nouvelle conversation" onClick={() => void clear()}>
            <SquarePen />
          </Button>
        )}
        <Button variant="ghost" size="icon" aria-label="Fermer le copilote" title="Fermer (Échap)" onClick={onClose}>
          <XIcon />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-live="polite">
        {messages.length === 0 ? (
          <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center gap-6 px-4 py-8 text-center">
            <div className="flex size-11 items-center justify-center rounded-full bg-ai/15 text-ai">
              <Sparkles className="size-5" aria-hidden />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-semibold">Salut ! On regarde quoi ? 👋</h2>
              <p className="text-sm text-muted-foreground">
                Je connais tes opérations des {HISTORY_MONTHS} derniers mois et l'état de{' '}
                {formatMonth(month).toLowerCase()}.
              </p>
            </div>
            <div className="grid w-full gap-2 sm:grid-cols-2">
              {STARTERS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => send(starter)}
                  className="rounded-xl border bg-card px-3.5 py-3 text-left text-sm text-muted-foreground transition-colors hover:border-ai/50 hover:bg-ai/5 hover:text-foreground active:scale-[0.99]"
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-2xl space-y-6 px-4 py-4">
            {messages.map((m, i) =>
              m.role === 'user' ? (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[85%] rounded-3xl bg-secondary px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap">
                    {m.text}
                  </div>
                </div>
              ) : (
                <div key={i} className="flex gap-3">
                  <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-ai/15 text-ai">
                    <Sparkles className="size-3.5" aria-hidden />
                  </div>
                  <div className="min-w-0 flex-1 pt-0.5 text-sm leading-relaxed text-foreground/90">
                    {m.text ? <Markdown text={m.text} renderFence={renderBlock} /> : <Thinking />}
                  </div>
                </div>
              ),
            )}
            {error && (
              <p role="alert" className="text-xs text-loss">
                {error}
              </p>
            )}
            <div ref={end} />
          </div>
        )}
        {messages.length === 0 && error && (
          <p role="alert" className="px-4 pb-4 text-center text-xs text-loss">
            {error}
          </p>
        )}
      </div>

      <form
        className="mx-auto w-full max-w-2xl shrink-0 px-3 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:pb-3"
        onSubmit={(e) => {
          e.preventDefault()
          void send(draft)
        }}
      >
        <div className="flex items-end gap-2 rounded-3xl border bg-card py-1.5 pr-1.5 pl-4 shadow-sm transition-colors focus-within:border-ai/50">
          <textarea
            ref={input}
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
            placeholder="Demande-moi ce que tu veux…"
            className="max-h-40 min-h-8 flex-1 resize-none bg-transparent py-1.5 text-sm outline-none field-sizing-content placeholder:text-muted-foreground/60"
          />
          {busy ? (
            <Button
              type="button"
              size="icon"
              variant="secondary"
              aria-label="Arrêter"
              className="rounded-full"
              onClick={() => abort.current?.abort()}
            >
              <Square className="fill-current" />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              aria-label="Envoyer"
              disabled={!draft.trim()}
              className="rounded-full bg-ai text-ai-foreground hover:bg-ai/85"
            >
              <ArrowUp />
            </Button>
          )}
        </div>
        <p className="mt-1.5 text-center text-[11px] text-muted-foreground/70">
          Je peux me tromper : vérifie les chiffres importants.
        </p>
      </form>
    </div>
  )
}

/** Trois points qui pulsent, le temps que la réponse commence. */
function Thinking() {
  return (
    <span className="flex h-6 items-center gap-1" role="status" aria-label="Réponse en cours">
      {[0, 150, 300].map((delay) => (
        <span
          key={delay}
          className="size-1.5 animate-pulse rounded-full bg-ai"
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  )
}
