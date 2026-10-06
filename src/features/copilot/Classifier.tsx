import { useAction } from 'convex/react'
import { CalendarDays, Check, Sparkles } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Picker } from '@/components/Picker'
import { classificationCandidates, type Suggestion, vetRules } from '@/domain/ai/classify'
import { formatMonth } from '@/domain/budgetMonth'
import { natureOf, NOT_PLANNED, plannedPoste, POSTE_NATURE, resolveCategory, ruleCondition, ruleKind, type Settings } from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { haptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { type ReviewRule, useAi } from '@/store/ai'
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

const valueOf = (target: { categoryId: string | null; newCategory?: string }) =>
  target.categoryId ?? `${NEW_PREFIX}${target.newCategory}`

/** Catégorie choisie dans le sélecteur ; la ligne du budget ne reste que si elle est de même nature. */
function retarget<T extends { categoryId: string | null; newCategory?: string; plannedId?: string }>(
  item: T,
  value: string,
  settings: Settings,
): T {
  const created = value.startsWith(NEW_PREFIX)
  const nature = created ? 'expense' : natureOf(value, settings)
  const poste = plannedPoste(item.plannedId, settings)
  const { plannedId: _, ...rest } = item
  return {
    ...rest,
    categoryId: created ? null : value,
    newCategory: created ? value.slice(NEW_PREFIX.length) : undefined,
    ...(poste && POSTE_NATURE[poste.kind] === nature ? { plannedId: poste.id } : {}),
  } as T
}

const formatDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/**
 * Classement par Gemini des opérations restées en repli, un mois à la fois : un avis par
 * opération et des règles proposées, relus avant validation. Une règle acceptée classe ses
 * opérations et les suivantes ; le reste devient un choix manuel.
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
  const rules = ai.rules
  const ruleOf = new Map(rules.flatMap((r) => r.transactionIds.map((id) => [id, r] as const)))

  const currentOf = (s: Suggestion) => resolveCategory(byId.get(s.transactionId)!, settings).categoryId
  // Une ligne change quelque chose si la catégorie ou la ligne du budget retenue diffère de celle en place.
  const changes = (s: Suggestion) =>
    s.categoryId === null || s.categoryId !== currentOf(s) || s.plannedId !== resolveCategory(byId.get(s.transactionId)!, settings).plannedId
  const loose = suggestions.filter((s) => !ruleOf.has(s.transactionId))
  const changing = loose.filter(changes)
  const kept = loose.filter((s) => !changes(s))
  const reviewedMonths = [...new Set(suggestions.map((s) => byId.get(s.transactionId)!.budgetMonth))].sort().reverse()

  /** Analyse les mois donnés, les uns après les autres, puis vérifie les règles proposées. */
  const run = async (list: string[]) => {
    setBusy(true)
    setError(null)
    try {
      const found: Awaited<ReturnType<typeof classify>> = { suggestions: [], rules: [] }
      for (const m of list) {
        const result = await classify({ month: m, allowNewCategories: ai.allowNewCategories })
        found.suggestions.push(...result.suggestions)
        found.rules.push(...result.rules)
      }
      const { transactions: all } = useLedger.getState()
      ai.setReview({
        suggestions: found.suggestions,
        rules: vetRules(found.rules, found.suggestions, all, useSettings.getState()),
      })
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

  const chooseOperation = (id: string, value: string) =>
    ai.setReview({
      rules: ai.rules,
      suggestions: ai.suggestions.map((s) => (s.transactionId === id ? retarget(s, value, settings) : s)),
    })

  /** La catégorie d'une règle passe à ses opérations qui la suivaient. */
  const chooseRule = (rule: ReviewRule, value: string) => {
    const next = retarget(rule, value, settings)
    ai.setReview({
      rules: ai.rules.map((r) => (r.id === rule.id ? next : r)),
      suggestions: ai.suggestions.map((s) =>
        rule.transactionIds.includes(s.transactionId) && valueOf(s) === valueOf(rule)
          ? { ...retarget(s, value, settings), plannedId: next.plannedId }
          : s,
      ),
    })
  }

  const toggleRule = (rule: ReviewRule) =>
    ai.setReview({
      suggestions: ai.suggestions,
      rules: ai.rules.map((r) => (r.id === rule.id ? { ...r, declined: !r.declined } : r)),
    })

  /**
   * Applique d'un coup tout ce qui a été relu. Une règle cochée est créée et classe ses
   * opérations ; une opération qu'elle ne classe pas comme on l'a choisi, ou qu'aucune règle ne
   * couvre, reçoit un choix manuel, même laissée dans sa catégorie : elle n'est plus « à classer ».
   */
  const validate = () => {
    const state = () => useSettings.getState()
    // Plusieurs lignes peuvent partager la même nouvelle catégorie : on ne la crée qu'une fois.
    const categoryOf = (target: { categoryId: string | null; newCategory?: string }) =>
      target.categoryId ??
      state().categories.find((c) => c.name.toLowerCase() === target.newCategory!.toLowerCase())?.id ??
      state().addCategory(target.newCategory!)

    const created = new Map<string, { categoryId: string; plannedId?: string }>()
    for (const rule of rules) {
      if (rule.declined) continue
      const categoryId = categoryOf(rule)
      state().addRule({ ...rule.condition, categoryId, ...(rule.plannedId ? { plannedId: rule.plannedId } : {}) })
      for (const id of rule.transactionIds) created.set(id, { categoryId, plannedId: rule.plannedId })
    }
    let manual = 0
    for (const s of suggestions) {
      const categoryId = categoryOf(s)
      const rule = created.get(s.transactionId)
      // La règle classe et rattache les opérations qui la suivent.
      if (rule?.categoryId === categoryId) continue
      state().assign(s.transactionId, categoryId, { fromAi: categoryId !== currentOf(s) })
      // Une règle qui rattache à une ligne s'applique aussi à ses exceptions, sauf « aucune » choisie ici.
      if (s.plannedId !== undefined || rule?.plannedId !== undefined) state().linkPlanned(s.transactionId, s.plannedId ?? NOT_PLANNED)
      manual += 1
    }
    const ruleCount = rules.filter((r) => !r.declined).length
    ai.setReview({ suggestions: [], rules: [] })
    haptic('success')
    toast(
      [
        ruleCount > 0 && `${ruleCount} règle${ruleCount > 1 ? 's' : ''} créée${ruleCount > 1 ? 's' : ''}`,
        manual > 0 && `${manual} opération${manual > 1 ? 's' : ''} classée${manual > 1 ? 's' : ''} sans règle`,
      ]
        .filter(Boolean)
        .join(', ') || 'Classement validé',
    )
  }

  const categoryPicker = (
    label: string,
    target: { categoryId: string | null; newCategory?: string },
    onChange: (value: string) => void,
    highlighted: boolean,
  ) => (
    <CategoryPicker
      label={label}
      value={valueOf(target)}
      onChange={onChange}
      muted={!highlighted}
      className={cn('w-40 shrink-0 sm:w-48', highlighted && 'border-ai/40')}
      after={
        target.newCategory
          ? [
              {
                value: valueOf(target),
                label: `Nouvelle : ${target.newCategory}`,
                icon: <Sparkles className="size-3.5 shrink-0 text-ai" aria-hidden />,
              },
            ]
          : []
      }
    />
  )

  const lineName = (plannedId: string | undefined) => plannedPoste(plannedId, settings)?.name

  const operationRow = (s: Suggestion, rule?: ReviewRule) => {
    const t: Transaction = byId.get(s.transactionId)!
    // Dans une règle, l'opération qui la suit n'a pas besoin de redire sa justification.
    const follows = rule && !rule.declined && valueOf(s) === valueOf(rule)
    const line = lineName(follows ? rule.plannedId : s.plannedId)
    return (
      <li key={s.transactionId} className="flex items-center gap-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">{t.label}</p>
          <p className="line-clamp-2 text-xs text-muted-foreground sm:line-clamp-1" title={s.reason}>
            <span className="num">{formatDay(t.date)}</span> · <Amount cents={t.amount} tone="auto" />
            {line && <> · {line}</>}
            {!follows && s.reason && <> · {s.reason}</>}
          </p>
        </div>
        {categoryPicker(`Catégorie de ${t.label}`, s, (value) => chooseOperation(s.transactionId, value), !follows && changes(s))}
      </li>
    )
  }

  const ruleBlock = (rule: ReviewRule) => {
    const line = lineName(rule.plannedId)
    const scope = rule.others > 0 && `aussi ${rule.others} autre${rule.others > 1 ? 's' : ''} à classer`
    return (
      <li key={rule.id} className="py-2.5">
        <div className="flex items-center gap-3">
          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={!rule.declined}
              onChange={() => toggleRule(rule)}
              aria-label={`Créer la règle ${ruleCondition(rule.condition)}`}
              className="accent-foreground"
            />
            <span className="min-w-0">
              <span className={cn('block truncate text-sm', rule.declined && 'text-muted-foreground line-through')}>
                {ruleCondition(rule.condition)}
                {rule.condition.amount !== undefined && (
                  <>
                    {' '}
                    <Amount cents={rule.condition.amount} sign tone="muted" className="text-xs" />
                  </>
                )}
              </span>
              <span className="line-clamp-2 text-xs text-muted-foreground sm:line-clamp-1" title={rule.reason}>
                {[ruleKind(rule.condition), line, scope, rule.reason].filter(Boolean).join(' · ')}
              </span>
            </span>
          </label>
          {categoryPicker(`Catégorie de la règle ${ruleCondition(rule.condition)}`, rule, (value) => chooseRule(rule, value), !rule.declined)}
        </div>
        <ul className="mt-1 ml-1.5 divide-y border-l pl-4">
          {suggestions.filter((s) => ruleOf.get(s.transactionId) === rule).map((s) => operationRow(s, rule))}
        </ul>
      </li>
    )
  }

  const group = (title: string, count: number, children: ReactNode) =>
    count > 0 && (
      <div>
        <h3 className="text-xs text-muted-foreground">
          {title} · <span className="num">{count}</span>
        </h3>
        <ul className="divide-y">{children}</ul>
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
          {group('Règles proposées', rules.length, rules.map(ruleBlock))}
          {group('Reclassées', changing.length, changing.map((s) => operationRow(s)))}
          {group('Inchangées', kept.length, kept.map((s) => operationRow(s)))}
          <div className="flex items-center gap-2 pt-1">
            <Button size="sm" onClick={validate} className="bg-ai text-ai-foreground hover:bg-ai/85">
              <Check />
              Valider
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => ai.setReview({ suggestions: [], rules: [] })}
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
