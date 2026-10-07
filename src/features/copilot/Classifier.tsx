import { useAction, useMutation } from 'convex/react'
import { CalendarDays, Check, Sparkles } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Picker } from '@/components/Picker'
import { classificationCandidates, type Suggestion } from '@/domain/ai/classify'
import { formatMonth } from '@/domain/budgetMonth'
import { shownLabel } from '@/domain/labels'
import { natureOf, plannedPoste, POSTE_NATURE, resolveCategory, type Settings } from '@/domain/settings'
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

/** Catégorie choisie dans le sélecteur ; la ligne du budget ne reste que si elle est de même nature. */
function retarget(s: Suggestion, value: string, settings: Settings): Suggestion {
  const created = value.startsWith(NEW_PREFIX)
  const nature = created ? 'expense' : natureOf(value, settings)
  const poste = plannedPoste(s.plannedId, settings)
  return {
    transactionId: s.transactionId,
    reason: s.reason,
    categoryId: created ? null : value,
    ...(created ? { newCategory: value.slice(NEW_PREFIX.length) } : {}),
    ...(poste && POSTE_NATURE[poste.kind] === nature ? { plannedId: poste.id } : {}),
  }
}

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
  // Une ligne change quelque chose si la catégorie ou la ligne du budget retenue diffère de celle en place.
  const changes = (s: Suggestion) =>
    s.categoryId === null || s.categoryId !== currentOf(s).categoryId || s.plannedId !== currentOf(s).plannedId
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
      if (s.plannedId && s.plannedId !== currentOf(s).plannedId) state().linkPlanned(s.transactionId, s.plannedId)
    }
    // Gemini a regardé chaque opération : ses noms s'enregistrent, et elle ne lui sera plus soumise
    // pour être nommée. Le reste du classé (par les règles, à la main) se nomme en arrière-plan.
    useLedger.getState().nameMany(
      suggestions.map((s) => ({
        txId: s.transactionId,
        named: true,
        ...(s.label ? { label: s.label } : {}),
        ...(s.description ? { description: s.description } : {}),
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
    const line = plannedPoste(s.plannedId, settings)?.name
    const about = s.description ?? t.description ?? s.reason
    return (
      <li key={s.transactionId} className="flex items-center gap-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">
            {s.label ?? shownLabel(t)}
            {/* Un libellé proposé laisse voir celui du relevé. */}
            {s.label && <span className="text-xs text-muted-foreground"> · {t.label}</span>}
          </p>
          <p className="truncate text-xs text-muted-foreground" title={about}>
            <span className="num">{formatDay(t.date)}</span> · <Amount cents={t.amount} tone="auto" />
            {line && <> · {line}</>}
            {about && <> · {about}</>}
          </p>
        </div>
        <CategoryPicker
          label={`Catégorie de ${s.label ?? shownLabel(t)}`}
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
      </li>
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
