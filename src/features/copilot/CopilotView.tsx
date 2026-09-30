import { useAuthToken } from '@convex-dev/auth/react'
import { useAction, useMutation, useQuery } from 'convex/react'
import { ConvexError } from 'convex/values'
import { ArrowUp, Check, LoaderCircle, Sparkles, Square, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { CategoryIcon } from '@/components/CategoryIcon'
import { classificationCandidates, type Suggestion } from '@/domain/ai/classify'
import { formatMonth } from '@/domain/budgetMonth'
import { todayIso } from '@/domain/pace'
import { resolveCategory } from '@/domain/settings'
import { convexSiteUrl, isDemo } from '@/lib/convex'
import { haptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { api } from '../../../convex/_generated/api'

const CHAT_URL = `${convexSiteUrl}/api/chat`

/** Préfixe de valeur du sélecteur pour une catégorie que Gemini propose de créer. */
const NEW_PREFIX = 'new:'

const STARTERS = [
  'Audite mes dépenses du mois.',
  'Repère les anomalies et les doublons.',
  'Où puis-je économiser 100 € le mois prochain ?',
]

const message = (e: unknown) =>
  e instanceof ConvexError && typeof e.data === 'string' ? e.data : e instanceof Error ? e.message : String(e)

export function CopilotView({ month }: { month: string }) {
  const status = useQuery(api.ai.status, isDemo ? 'skip' : {})
  // En démonstration, seule la revue des propositions est visible : il n'y a pas de serveur.
  if (isDemo) {
    return (
      <div className="space-y-8">
        <Classifier month={month} />
      </div>
    )
  }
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
  const settings = useSettings()
  const ai = useAi()
  const classify = useAction(api.ai.classify)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ error: boolean; text: string } | null>(null)

  const inMonth = useMemo(
    () => classificationCandidates(transactions, month, settings, new Set()),
    [transactions, month, settings],
  )
  // Une opération déjà analysée n'est pas renvoyée à chaque clic.
  const pending = inMonth.filter((t) => !ai.reviewedIds.includes(t.id)).length
  const reviewed = inMonth.length - pending
  const byId = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions])
  const suggestions = ai.suggestions.filter((s) => byId.has(s.transactionId))

  const currentOf = (s: Suggestion) => resolveCategory(byId.get(s.transactionId)!, settings)!.categoryId
  // Une ligne change quelque chose si la catégorie retenue diffère de celle en place.
  const changes = (s: Suggestion) => s.categoryId === null || s.categoryId !== currentOf(s)
  const changing = suggestions.filter(changes)

  const run = async () => {
    setBusy(true)
    setNote(null)
    try {
      const result = await classify({ month, allowNewCategories: ai.allowNewCategories })
      ai.setSuggestions([...suggestions, ...result.suggestions])
      setNote({
        error: false,
        text: `${result.analysed} opération${result.analysed > 1 ? 's analysées' : ' analysée'}. Relisez les propositions, corrigez si besoin, puis validez.`,
      })
    } catch (e) {
      setNote({ error: true, text: message(e) })
    } finally {
      setBusy(false)
    }
  }

  const choose = (transactionId: string, value: string) =>
    ai.setSuggestions(
      ai.suggestions.map((s) =>
        s.transactionId === transactionId
          ? { ...s, categoryId: value.startsWith(NEW_PREFIX) ? null : value }
          : s,
      ),
    )

  /** Applique d'un coup tout ce qui a été relu ; les lignes laissées telles quelles ne changent rien. */
  const validate = () => {
    for (const s of changing) {
      let categoryId = s.categoryId
      if (!categoryId) {
        // Plusieurs lignes peuvent partager la même nouvelle catégorie : on ne la crée qu'une fois.
        const state = useSettings.getState()
        const name = s.newCategory!
        categoryId =
          state.categories.find((c) => c.name.toLowerCase() === name.toLowerCase())?.id ??
          state.addCategory(name)
      }
      useSettings.getState().assign(s.transactionId, categoryId, { fromAi: true })
    }
    ai.setSuggestions([])
    haptic('success')
    setNote({
      error: false,
      text: `${changing.length} opération${changing.length > 1 ? 's reclassées' : ' reclassée'}.`,
    })
  }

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
        <Button size="sm" disabled={busy || pending === 0} onClick={run} className="bg-ai text-ai-foreground hover:bg-ai/85">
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
              const value = s.categoryId ?? `${NEW_PREFIX}${s.newCategory}`
              return (
                <li key={s.transactionId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 pr-2 pl-4">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="flex items-baseline gap-2 text-sm">
                      <span className={cn('truncate', !changes(s) && 'text-muted-foreground')}>{t.label}</span>
                      <Amount cents={t.amount} className="text-xs text-muted-foreground" />
                    </p>
                    {s.reason && <p className="mt-0.5 text-xs text-muted-foreground">{s.reason}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <CategoryIcon category={settings.categories.find((c) => c.id === s.categoryId)} />
                    <select
                      aria-label={`Catégorie proposée pour ${t.label}`}
                      value={value}
                      onChange={(e) => choose(s.transactionId, e.target.value)}
                      className={cn(
                        'h-8 w-48 cursor-pointer rounded-lg border bg-transparent px-2 text-xs transition-colors hover:bg-accent',
                        changes(s) ? 'border-ai/40 text-foreground' : 'text-muted-foreground',
                      )}
                    >
                      {settings.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                      {s.newCategory && (
                        <option value={`${NEW_PREFIX}${s.newCategory}`}>Nouvelle : {s.newCategory}</option>
                      )}
                    </select>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Retirer ${t.label} de la revue`}
                      className="text-muted-foreground"
                      onClick={() => ai.dismiss([s.transactionId])}
                    >
                      <X />
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={validate} className="bg-ai text-ai-foreground hover:bg-ai/85">
              <Check />
              {changing.length > 0
                ? `Valider ${changing.length} reclassement${changing.length > 1 ? 's' : ''}`
                : 'Tout laisser en place'}
            </Button>
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => ai.setSuggestions([])}>
              Tout ignorer
            </Button>
            <p className="text-xs text-muted-foreground">
              <span className="num">{suggestions.length - changing.length}</span> resteront dans leur
              catégorie actuelle.
            </p>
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
          <Button type="submit" size="icon" aria-label="Envoyer" disabled={!draft.trim()} className="bg-ai text-ai-foreground hover:bg-ai/85">
            <ArrowUp />
          </Button>
        )}
      </form>
    </section>
  )
}
