import { useAction, useMutation } from 'convex/react'
import { CalendarClock, CalendarDays, CalendarRange, Check, Sparkles } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { CategoryPicker } from '@/components/CategoryPicker'
import { inputClass } from '@/components/MoneyInput'
import { Picker } from '@/components/Picker'
import { PostePicker } from '@/components/PostePicker'
import { classificationCandidates, type Suggestion } from '@/domain/ai/classify'
import { formatMonth } from '@/domain/budgetMonth'
import { DESCRIPTION_MAX, LABEL_MAX, shownLabel } from '@/domain/labels'
import {
  envelopeOf,
  envelopesOf,
  natureOf,
  NOT_PLANNED,
  plannedPoste,
  POSTE_NATURE,
  resolveCategory,
  type Settings,
  targetsFor,
} from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { haptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { useSettings } from '@/store/settings'
import { api } from '../../../convex/_generated/api'
import { toast } from '@/store/toast'
import { AiLoader } from './AiLoader'
import { errorMessage } from './errors'

/** Dernière analyse d'après import déjà lancée. */
let lastAutoRun: number | null = null

/** Préfixe de valeur du sélecteur pour une catégorie que Gemini propose de créer. */
const NEW_PREFIX = 'new:'

const valueOf = (s: Suggestion) => s.categoryId ?? `${NEW_PREFIX}${s.newCategory}`

/** Catégorie retenue : celle choisie, ou une catégorie à créer, qui sera une dépense. */
const natureFor = (s: Suggestion, settings: Settings) => (s.categoryId === null ? 'expense' : natureOf(s.categoryId, settings))

/** Proposition modifiée pendant la revue ; un champ remis à `undefined` disparaît. */
function edited(s: Suggestion, change: Partial<Suggestion>): Suggestion {
  const next: Record<string, unknown> = { ...s, ...change }
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
  return next as unknown as Suggestion
}

/**
 * Catégorie choisie dans le sélecteur. Le libellé et la description proposés restent ; la ligne du
 * budget ne reste que si elle est de même nature, le lissage et l'exceptionnelle que pour une dépense.
 */
function retarget(s: Suggestion, value: string, settings: Settings): Suggestion {
  const created = value.startsWith(NEW_PREFIX)
  const target = { ...s, categoryId: created ? null : value, newCategory: created ? value.slice(NEW_PREFIX.length) : undefined }
  const nature = natureFor(target, settings)
  const poste = plannedPoste(s.plannedId, settings)
  const keepsLine = s.plannedId === NOT_PLANNED || (poste && POSTE_NATURE[poste.kind] === nature)
  return edited(target, {
    plannedId: keepsLine ? s.plannedId : undefined,
    ...(nature !== 'expense' ? { smoothing: undefined, exceptional: undefined } : {}),
  })
}

type Treatment = 'month' | 'smoothed' | 'exceptional'
const DEFAULT_SMOOTHING = 12
const treatmentIcon = <CalendarRange className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />

const formatDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/**
 * Classement par Gemini des opérations restées en repli, un mois à la fois : un avis par
 * opération, relu avant validation, qui devient un choix manuel. Aucune règle n'est créée.
 */
export function Classifier({
  available,
  autoRun,
}: {
  available: boolean
  /** Analyse lancée d'office (après un import), sur ces mois ; l'identifiant évite de la rejouer. */
  autoRun?: { id: number; months: string[] } | null
}) {
  const transactions = useLedger((s) => s.transactions)
  const settings = useSettings()
  const ai = useAi()
  const classify = useAction(api.ai.classify)
  const requestNaming = useMutation(api.naming.request)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Mois où il reste à classer, du plus récent au plus ancien, avec leur nombre d'opérations.
  const pending = useMemo(() => classificationCandidates(transactions, undefined, settings), [transactions, settings])
  const months = useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of pending) counts.set(t.budgetMonth, (counts.get(t.budgetMonth) ?? 0) + 1)
    return [...counts].sort(([a], [b]) => b.localeCompare(a))
  }, [pending])
  const [chosen, setChosen] = useState<string | null>(null)
  // Un mois entièrement classé laisse la place au plus récent de ceux qui restent.
  const month = months.some(([m]) => m === chosen) ? chosen! : months[0]?.[0]

  const byId = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions])
  const suggestions = ai.suggestions.filter((s) => byId.has(s.transactionId))

  const currentOf = (s: Suggestion) => resolveCategory(byId.get(s.transactionId)!, settings)
  // Ligne du budget retenue : celle choisie dans la revue, sinon celle en place.
  const plannedOf = (s: Suggestion) => s.plannedId ?? currentOf(s).plannedId ?? NOT_PLANNED
  // Une ligne change quelque chose si la catégorie ou la ligne du budget retenue diffère de celle en place.
  const changes = (s: Suggestion) =>
    s.categoryId === null || s.categoryId !== currentOf(s).categoryId || plannedOf(s) !== (currentOf(s).plannedId ?? NOT_PLANNED)
  // Opération ouverte pour en modifier le détail (libellé, description, ligne, place dans le budget).
  const [openId, setOpenId] = useState<string | null>(null)
  /** Entrée valide le champ (sa sortie enregistre ce qu'il faut) et referme le détail. */
  const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.blur()
    setOpenId(null)
  }
  // Les plus récentes d'abord, comme la liste des opérations.
  const byDate = (a: Suggestion, b: Suggestion) => {
    const x = byId.get(a.transactionId)!
    const y = byId.get(b.transactionId)!
    return y.date.localeCompare(x.date) || x.amount - y.amount
  }
  const changing = suggestions.filter(changes).sort(byDate)
  const kept = suggestions.filter((s) => !changes(s)).sort(byDate)
  const reviewedMonths = [...new Set(suggestions.map((s) => byId.get(s.transactionId)!.budgetMonth))].sort().reverse()

  /** Analyse les mois donnés, les uns après les autres ; les avis s'ajoutent à la revue. */
  const run = async (list: string[]) => {
    setBusy(true)
    setError(null)
    try {
      let found: Suggestion[] = []
      for (const m of list) {
        const result = await classify({ month: m, allowNewCategories: ai.allowNewCategories })
        found = [...found, ...result.suggestions]
      }
      ai.setSuggestions([...useAi.getState().suggestions, ...found])
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  // Après un import : l'analyse part d'elle-même, une seule fois, même si l'écran est rouvert, sur
  // le plus récent des mois importés ; les autres se classent ensuite un par un.
  useEffect(() => {
    if (!autoRun || !available || busy || lastAutoRun === autoRun.id) return
    lastAutoRun = autoRun.id
    const latest = autoRun.months.filter((m) => months.some(([p]) => p === m)).sort().at(-1)
    if (latest) {
      setChosen(latest)
      void run([latest])
    }
  })

  const choose = (id: string, value: string) =>
    ai.setSuggestions(ai.suggestions.map((s) => (s.transactionId === id ? retarget(s, value, settings) : s)))
  const edit = (id: string, change: Partial<Suggestion>) =>
    ai.setSuggestions(ai.suggestions.map((s) => (s.transactionId === id ? edited(s, change) : s)))

  /**
   * Applique d'un coup tout ce qui a été relu : chaque opération reçoit un choix manuel, même
   * laissée dans sa catégorie, et n'est plus « à classer ».
   */
  const validate = () => {
    const state = () => useSettings.getState()
    for (const s of suggestions) {
      // Plusieurs lignes peuvent partager la même nouvelle catégorie : on ne la crée qu'une fois.
      const categoryId =
        s.categoryId ??
        state().categories.find((c) => c.name.toLowerCase() === s.newCategory!.toLowerCase())?.id ??
        state().addCategory(s.newCategory!)
      state().assign(s.transactionId, categoryId, { fromAi: changes(s) })
      if (plannedOf(s) !== (currentOf(s).plannedId ?? NOT_PLANNED)) state().linkPlanned(s.transactionId, plannedOf(s))
      if (s.smoothing) state().smooth(s.transactionId, s.smoothing)
      if (s.exceptional && !useLedger.getState().exceptionalIds.includes(s.transactionId)) {
        useLedger.getState().toggleExceptional(s.transactionId)
      }
    }
    // Gemini a regardé chaque opération : ses noms s'enregistrent, et elle ne lui sera plus soumise
    // pour être nommée. Le reste du classé (par les règles, à la main) se nomme en arrière-plan.
    useLedger.getState().nameMany(
      suggestions.map((s) => ({
        txId: s.transactionId,
        named: true,
        ...(s.label?.trim() ? { label: s.label.trim() } : {}),
        ...(s.description?.trim() ? { description: s.description.trim() } : {}),
      })),
    )
    requestNaming().catch(() => {})
    ai.setSuggestions([])
    haptic('success')
    toast(
      `${changing.length} opération${changing.length > 1 ? 's' : ''} reclassée${changing.length > 1 ? 's' : ''}` +
        (kept.length > 0 ? `, ${kept.length} confirmée${kept.length > 1 ? 's' : ''}` : ''),
    )
  }

  const row = (s: Suggestion) => {
    const t: Transaction = byId.get(s.transactionId)!
    const name = s.label?.trim() || shownLabel(t)
    const about = s.description?.trim() || t.description
    const line = plannedPoste(plannedOf(s), settings)?.name
    const open = openId === s.transactionId
    return (
      <li key={s.transactionId} className="py-2.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setOpenId(open ? null : s.transactionId)}
            aria-expanded={open}
            className="min-w-0 flex-1 cursor-pointer text-left"
          >
            <p className="truncate text-sm">
              {name}
              {about && <span className="text-muted-foreground"> · {about}</span>}
            </p>
            <p className="truncate text-xs text-muted-foreground" title={s.reason || undefined}>
              <span className="num">{formatDay(t.date)}</span> · <Amount cents={t.amount} tone="auto" />
              {/* Ligne prévue et place dans le budget, comme dans la liste des opérations. */}
              {line && (
                <>
                  {' · '}
                  <CalendarClock className="inline size-3 align-[-2px]" aria-label="Dépense prévue" /> {line}
                </>
              )}
              {s.exceptional && (
                <>
                  {' · '}
                  <span className="text-warn">Exceptionnelle</span>
                </>
              )}
              {!s.exceptional && s.smoothing && (
                <>
                  {' · '}
                  <span className="text-warn" aria-label={`Lissée sur ${s.smoothing} mois`}>
                    <CalendarRange className="inline size-3 align-[-2px]" aria-hidden /> <span className="num">{s.smoothing}</span> mois
                  </span>
                </>
              )}
              {s.reason && <> · {s.reason}</>}
            </p>
          </button>
          <Confidence level={s.confidence} />
          <CategoryPicker
            label={`Catégorie de ${name}`}
            amount={t.amount}
            value={valueOf(s)}
            onChange={(value) => choose(s.transactionId, value)}
            muted={!changes(s)}
            className={cn('w-40 shrink-0 sm:w-48', changes(s) && 'border-ai/40')}
            after={
              s.newCategory
                ? [
                    {
                      value: valueOf(s),
                      label: `Nouvelle : ${s.newCategory}`,
                      icon: <Sparkles className="size-3.5 shrink-0 text-ai" aria-hidden />,
                    },
                  ]
                : []
            }
          />
        </div>
        {open && details(s, t)}
      </li>
    )
  }

  /** Détail modifiable d'une opération de la revue, appliqué avec le reste à la validation. */
  const details = (s: Suggestion, t: Transaction) => {
    const nature = natureFor(s, settings)
    const envelope = s.categoryId ? envelopesOf(settings).find((e) => e.id === envelopeOf(s.categoryId!, settings)) : undefined
    const treatment: Treatment = s.exceptional ? 'exceptional' : s.smoothing ? 'smoothed' : 'month'
    const field = 'space-y-1 text-xs text-muted-foreground'
    return (
      <div className="mt-2 grid gap-3 rounded-lg border bg-background/50 p-3 sm:grid-cols-2">
        <label className={field}>
          <span>Libellé</span>
          <input
            value={s.label ?? ''}
            placeholder={shownLabel(t)}
            maxLength={LABEL_MAX}
            onChange={(e) => edit(s.transactionId, { label: e.target.value || undefined })}
            onKeyDown={blurOnEnter}
            className={cn(inputClass, 'h-9 w-full text-foreground')}
          />
        </label>
        <label className={field}>
          <span>Description</span>
          <input
            value={s.description ?? ''}
            placeholder={t.description}
            maxLength={DESCRIPTION_MAX}
            onChange={(e) => edit(s.transactionId, { description: e.target.value || undefined })}
            onKeyDown={blurOnEnter}
            className={cn(inputClass, 'h-9 w-full text-foreground')}
          />
        </label>
        {nature !== 'internal' && (
          <div className={field}>
            <span>Ligne du budget</span>
            <PostePicker
              label={`Ligne du budget de ${s.label?.trim() || shownLabel(t)}`}
              nature={nature}
              envelopeName={envelope?.name}
              value={plannedOf(s)}
              onChange={(value) => edit(s.transactionId, { plannedId: value })}
              settings={settings}
              targets={targetsFor(settings, t.budgetMonth)}
            />
          </div>
        )}
        {nature === 'expense' && (
          <div className={field}>
            <span>Prise en compte</span>
            <div className="flex items-center gap-2">
              <Picker
                label={`Place de ${s.label?.trim() || shownLabel(t)} dans le budget`}
                value={treatment}
                onChange={(next) =>
                  edit(s.transactionId, {
                    smoothing: next === 'smoothed' ? DEFAULT_SMOOTHING : undefined,
                    exceptional: next === 'exceptional' ? true : undefined,
                  })
                }
                className="h-9 min-w-0 flex-1"
                options={[
                  { value: 'month', label: 'Dans le budget du mois', icon: treatmentIcon },
                  { value: 'smoothed', label: 'Lissée sur plusieurs mois', icon: treatmentIcon },
                  { value: 'exceptional', label: 'Exceptionnelle, hors budget', icon: treatmentIcon },
                ]}
              />
              {treatment === 'smoothed' && (
                <label className="flex shrink-0 items-center gap-1.5 text-sm text-foreground">
                  <input
                    key={s.smoothing}
                    aria-label="Nombre de mois du lissage"
                    inputMode="numeric"
                    defaultValue={s.smoothing}
                    onBlur={(e) => {
                      const n = Math.round(Number(e.target.value))
                      if (!Number.isInteger(n) || n < 2 || n > 60) e.target.value = String(s.smoothing)
                      else edit(s.transactionId, { smoothing: n })
                    }}
                    onKeyDown={blurOnEnter}
                    className={cn(inputClass, 'num h-9 w-14 text-right')}
                  />
                  mois
                </label>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  const group = (title: string, list: Suggestion[]) =>
    list.length > 0 && (
      <div>
        <h3 className="text-xs text-muted-foreground">
          {title} · <span className="num">{list.length}</span>
        </h3>
        <ul className="divide-y">{list.map(row)}</ul>
      </div>
    )

  return (
    <section className="space-y-4 rounded-xl border border-ai/25 bg-card p-4">
      {suggestions.length === 0 ? (
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
          {busy ? (
            <AiLoader label={`Budgette classe ${month ? formatMonth(month).toLowerCase() : 'tes opérations'}…`} />
          ) : (
            <p className="text-sm">
              <span className="num">{pending.length}</span> opération{pending.length > 1 ? 's' : ''} à classer
            </p>
          )}
          {available ? (
            !busy &&
            month && (
              <div className="flex flex-wrap items-center gap-2">
                {months.length > 1 && (
                  <Picker
                    label="Mois à classer"
                    value={month}
                    onChange={setChosen}
                    className="w-auto"
                    options={months.map(([m, count]) => ({
                      value: m,
                      label: `${formatMonth(m)} · ${count}`,
                      icon: <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
                    }))}
                  />
                )}
                <Button size="sm" onClick={() => void run([month])} className="bg-ai text-ai-foreground hover:bg-ai/85">
                  <Sparkles />
                  {months.length > 1 ? 'Classer' : 'Classer avec Gemini'}
                </Button>
              </div>
            )
          ) : (
            <p className="text-xs text-muted-foreground">Gemini n'est pas configuré : classez à la main ci-dessous.</p>
          )}
        </div>
      ) : (
        <>
          <h2 className="text-sm font-medium">{reviewedMonths.map((m) => formatMonth(m)).join(', ')}</h2>
          {group('Reclassées', changing)}
          {group('Inchangées', kept)}
          <div className="flex items-center gap-2 pt-1">
            <Button size="sm" onClick={validate} className="bg-ai text-ai-foreground hover:bg-ai/85">
              <Check />
              Valider
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => ai.setSuggestions([])}
            >
              Annuler
            </Button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-loss">
          {error}
        </p>
      )}
    </section>
  )
}

const CONFIDENCE_LABEL = { 0: 'laissée en place', 1: 'incertain', 2: 'probable', 3: 'sûr' } as const

/** Fiabilité du classement selon Gemini, en trois barres : une seule allumée appelle un coup d'œil. */
function Confidence({ level }: { level?: 0 | 1 | 2 | 3 }) {
  if (level === undefined) return null
  return (
    <span className="flex h-3.5 shrink-0 items-end gap-0.5" role="img" aria-label={`Classement ${CONFIDENCE_LABEL[level]}`} title={CONFIDENCE_LABEL[level]}>
      {[1, 2, 3].map((bar) => (
        <span key={bar} className={cn('w-1 rounded-[1px]', bar <= level ? 'bg-ai' : 'bg-ai/20')} style={{ height: 4 + bar * 3 }} />
      ))}
    </span>
  )
}
