import { useAuthToken } from '@convex-dev/auth/react'
import { useAction, useMutation, useQuery } from 'convex/react'
import { ConvexError } from 'convex/values'
import { ArrowUp, Check, LoaderCircle, Sparkles, Square, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { classificationCandidates, type Suggestion } from '@/domain/ai/classify'
import { formatMonth } from '@/domain/budgetMonth'
import { todayIso } from '@/domain/pace'
import { convexSiteUrl } from '@/lib/convex'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { api } from '../../../convex/_generated/api'

const CHAT_URL = `${convexSiteUrl}/api/chat`

const STARTERS = [
  'Audite mes dépenses du mois.',
  'Repère les anomalies et les doublons.',
  'Où puis-je économiser 100 € le mois prochain ?',
]

const message = (e: unknown) =>
  e instanceof ConvexError && typeof e.data === 'string' ? e.data : e instanceof Error ? e.message : String(e)

export function CopilotView({ month }: { month: string }) {
  const status = useQuery(api.ai.status)
  return (
    <div className="space-y-8">
      <Connection />
      {status?.configured && (
        <>
          <Classifier month={month} />
          <Chat month={month} />
        </>
      )}
    </div>
  )
}

function Connection() {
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
            La clé est gardée sur le serveur et n'atteint jamais ce navigateur. Copilote :{' '}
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
                setResult(await test().catch((e) => ({ ok: false, message: message(e) })))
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

function Classifier({ month }: { month: string }) {
  const transactions = useLedger((s) => s.transactions)
  const exceptionalIds = useLedger((s) => s.exceptionalIds)
  const settings = useSettings()
  const ai = useAi()
  const classify = useAction(api.ai.classify)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ error: boolean; text: string } | null>(null)

  const inMonth = useMemo(
    () => classificationCandidates(transactions, month, settings, new Set(exceptionalIds)),
    [transactions, month, settings, exceptionalIds],
  )
  // Une opération déjà analysée n'est pas renvoyée à chaque clic.
  const pending = inMonth.filter((t) => !ai.reviewedIds.includes(t.id)).length
  const reviewed = inMonth.length - pending
  const byId = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions])
  const suggestions = ai.suggestions.filter((s) => byId.has(s.transactionId))

  const run = async () => {
    setBusy(true)
    setNote(null)
    try {
      const result = await classify({ month, allowNewCategories: ai.allowNewCategories })
      ai.setSuggestions([...suggestions, ...result.suggestions])
      const found = result.suggestions.length
      const untouched = result.analysed - found
      setNote({
        error: false,
        text:
          `${result.analysed} analysée${result.analysed > 1 ? 's' : ''} : ` +
          `${found} suggestion${found > 1 ? 's' : ''}` +
          (untouched > 0
            ? `, ${untouched} laissée${untouched > 1 ? 's' : ''} en Divers, faute de marchand reconnu.`
            : '.'),
      })
    } catch (e) {
      setNote({ error: true, text: message(e) })
    } finally {
      setBusy(false)
    }
  }

  const accept = (list: Suggestion[]) => {
    for (const s of list) {
      let categoryId = s.categoryId
      if (!categoryId) {
        // Plusieurs suggestions peuvent partager la même nouvelle catégorie : on ne la crée qu'une fois.
        const state = useSettings.getState()
        const name = s.newCategory!
        categoryId =
          state.categories.find((c) => c.name.toLowerCase() === name.toLowerCase())?.id ??
          state.addCategory(name)
      }
      useSettings.getState().assign(s.transactionId, categoryId, { fromAi: true })
    }
    ai.dismiss(list.map((s) => s.transactionId))
  }

  const categoryName = (s: Suggestion) =>
    s.categoryId ? settings.categories.find((c) => c.id === s.categoryId)?.name : s.newCategory

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">Classification</h2>
          <p className="text-xs text-muted-foreground">
            <span className="num">{pending}</span> opération{pending > 1 ? 's' : ''} en Divers à analyser
            en {formatMonth(month).toLowerCase()}
            {reviewed > 0 && (
              <>
                {' · '}
                <span className="num">{reviewed}</span> déjà analysée{reviewed > 1 ? 's' : ''}{' '}
                <button
                  type="button"
                  className="underline underline-offset-2 hover:text-foreground"
                  onClick={() => {
                    ai.forgetReviewed(inMonth.map((t) => t.id))
                    setNote(null)
                  }}
                >
                  Réanalyser
                </button>
              </>
            )}
          </p>
        </div>
        <Button size="sm" disabled={busy || pending === 0} onClick={run} className="bg-ai text-black hover:bg-ai/85">
          {busy ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
          Classer avec Gemini
        </Button>
      </div>

      <label className="flex items-center gap-2.5 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={ai.allowNewCategories}
          onChange={(e) => ai.setAllowNewCategories(e.target.checked)}
          className="accent-foreground"
        />
        Autoriser Gemini à proposer de nouvelles catégories (au moins deux opérations chacune)
      </label>

      {note && (
        <p role="status" className={cn('text-xs', note.error ? 'text-loss' : 'text-muted-foreground')}>
          {note.text}
        </p>
      )}

      {suggestions.length > 0 && (
        <>
          <ul className="divide-y rounded-xl border bg-card">
            {suggestions.map((s) => {
              const t = byId.get(s.transactionId)!
              return (
                <li key={s.transactionId} className="flex items-center gap-3 py-2.5 pr-2 pl-4">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-baseline gap-2 text-sm">
                      <span className="truncate">{t.label}</span>
                      <Amount cents={t.amount} className="text-xs text-muted-foreground" />
                    </p>
                    <p className="mt-0.5 text-xs">
                      <span className="text-ai">
                        {s.categoryId ? categoryName(s) : `Nouvelle catégorie : ${categoryName(s)}`}
                      </span>
                      {s.reason && <span className="text-muted-foreground"> · {s.reason}</span>}
                    </p>
                  </div>
                  <Button variant="ghost" size="icon" aria-label={`Accepter pour ${t.label}`} onClick={() => accept([s])}>
                    <Check />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Ignorer pour ${t.label}`}
                    className="text-muted-foreground"
                    onClick={() => ai.dismiss([s.transactionId])}
                  >
                    <X />
                  </Button>
                </li>
              )
            })}
          </ul>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => accept(suggestions)}>
              Tout accepter
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => ai.dismiss(suggestions.map((s) => s.transactionId))}
            >
              Tout ignorer
            </Button>
          </div>
        </>
      )}
    </section>
  )
}

function Chat({ month }: { month: string }) {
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
      if (!abort.current.signal.aborted) setError(message(e))
    } finally {
      setLive(null)
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">Copilote</h2>
          <p className="text-xs text-muted-foreground">
            Connaît l'état et les opérations de {formatMonth(month).toLowerCase()}
          </p>
        </div>
        {messages.length > 0 && !busy && (
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void clear()}>
            Effacer
          </Button>
        )}
      </div>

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
        <div className="space-y-3" aria-live="polite">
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
        <p role="alert" className="text-xs text-loss">
          {error}
        </p>
      )}

      <form
        className="flex items-end gap-2 rounded-xl border bg-card p-2 focus-within:border-ai/50"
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
          <Button type="submit" size="icon" aria-label="Envoyer" disabled={!draft.trim()} className="bg-ai text-black hover:bg-ai/85">
            <ArrowUp />
          </Button>
        )}
      </form>
    </section>
  )
}
