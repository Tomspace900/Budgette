import { Check, ChevronDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { useTransactionsByRefs } from '@/data/ledger'
import { type ChangeSet, NEW_LINE, type OperationChange, type RuleChange } from '@/domain/ai/changes'
import { indexByRef } from '@/domain/ai/refs'
import { shownLabel } from '@/domain/labels'
import { formatEur } from '@/domain/money'
import {
  budgetStart,
  NOT_PLANNED,
  plannedIn,
  plannedPoste,
  resolveCategory,
  ruleCondition,
  type Settings,
  targetsFor,
} from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { haptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { useLedger } from '@/store/ledger'
import { restoreSettings, snapshotSettings, useSettings } from '@/store/settings'
import { toastUndo } from '@/store/toast'

/** Lignes montrées avant « Voir les autres ». */
const FOLDED = 5

const formatDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** Dépense prévue du budget du mois de la demande, par son nom : une ligne créée l'y est. */
const plannedNamed = (name: string, settings: Settings, month: string) =>
  plannedIn(settings, targetsFor(settings, month)).find((p) => p.name === name)

/** Ligne visée par un changement : existante, ou créée par la proposition (désignée par son nom). */
const lineOf = (id: string | undefined, settings: Settings, month: string) =>
  id?.startsWith(NEW_LINE) ? plannedNamed(id.slice(NEW_LINE.length), settings, month)?.id : id

const sameRule = (a: RuleChange, settings: Settings, month: string) =>
  settings.rules.some(
    (r) =>
      r.contains === a.contains &&
      r.merchant === a.merchant &&
      r.amount === a.amount &&
      r.categoryId === a.categoryId &&
      r.plannedId === lineOf(a.plannedId, settings, month),
  )

/** Le changement est déjà en place : rien à appliquer pour cette opération. */
function applied(o: OperationChange, t: Transaction, settings: Settings, exceptionalIds: string[], month: string): boolean {
  const resolution = resolveCategory(t, settings)
  return (
    (o.categoryId === undefined || resolution.categoryId === o.categoryId) &&
    (o.plannedId === undefined ||
      (o.plannedId === NOT_PLANNED ? !resolution.plannedId : resolution.plannedId === lineOf(o.plannedId, settings, month))) &&
    (o.smoothing === undefined || (settings.smoothing[t.id] ?? null) === o.smoothing) &&
    (o.exceptional === undefined || exceptionalIds.includes(t.id) === o.exceptional) &&
    (o.label === undefined || (t.customLabel ?? null) === o.label) &&
    (o.description === undefined || (t.description ?? null) === o.description)
  )
}

/**
 * Carte des modifications proposées par le copilote : ce qui changera, opération par opération,
 * puis « Appliquer ». Rien n'est appliqué avant ; « Annuler » remet tout comme avant.
 */
export function Changes({ changes }: { changes: ChangeSet }) {
  const refs = useMemo(() => changes.operations.map((o) => o.ref), [changes.operations])
  const { transactions } = useTransactionsByRefs(refs)
  const exceptionalIds = useLedger((s) => s.exceptionalIds)
  const settings = useSettings()
  const [expanded, setExpanded] = useState(false)
  const byRef = useMemo(() => indexByRef(transactions), [transactions])
  const operations = changes.operations.flatMap((o) => {
    const t = byRef.get(o.ref)
    return t ? [{ o, t }] : []
  })
  const done =
    operations.every(({ o, t }) => applied(o, t, settings, exceptionalIds, changes.month)) &&
    changes.rules.every((r) => sameRule(r, settings, changes.month)) &&
    changes.lines.every((l) => plannedNamed(l.name, settings, changes.month))
  const count = operations.length + changes.rules.length + changes.lines.length
  if (count === 0) return <p className="text-xs text-muted-foreground">Modifications introuvables.</p>

  const categoryName = (id: string) => settings.categories.find((c) => c.id === id)?.name ?? id
  const lineName = (id: string) =>
    id === NOT_PLANNED ? 'aucune ligne' : id.startsWith(NEW_LINE) ? id.slice(NEW_LINE.length) : (plannedPoste(id, settings)?.name ?? id)

  const describe = (o: OperationChange) =>
    [
      o.categoryId !== undefined && `→ ${categoryName(o.categoryId)}`,
      o.plannedId !== undefined && (o.plannedId === NOT_PLANNED ? 'aucune ligne' : `ligne ${lineName(o.plannedId)}`),
      o.smoothing !== undefined && (o.smoothing === null ? 'lissage retiré' : `lissée sur ${o.smoothing} mois`),
      o.exceptional !== undefined && (o.exceptional ? 'exceptionnelle' : 'dans le budget'),
      o.label !== undefined && (o.label === null ? 'libellé du relevé' : `libellé « ${o.label} »`),
      o.description !== undefined && (o.description === null ? 'sans description' : `« ${o.description} »`),
    ]
      .filter(Boolean)
      .join(' · ')

  const apply = () => {
    const state = () => useSettings.getState()
    const ledger = () => useLedger.getState()
    const snapshot = snapshotSettings()
    const before = operations.map(({ t }) => ({
      id: t.id,
      assignment: state().assignments[t.id] ?? null,
      planned: state().plannedLinks[t.id] ?? null,
      smoothing: state().smoothing[t.id] ?? null,
      exceptional: ledger().exceptionalIds.includes(t.id),
      label: t.customLabel ?? null,
      description: t.description ?? null,
    }))

    // Les lignes d'abord : changements et règles peuvent les viser par leur nom.
    const lineIds = new Map<string, string>()
    for (const line of changes.lines) {
      if (plannedNamed(line.name, state(), changes.month)) continue
      const id = state().addPlanned(line.name)
      if (line.yearly) state().setPlannedPeriod(id, 'yearly')
      // Elle rejoint le budget du mois affiché pendant la demande, et lui seul.
      state().setTargets(budgetStart(state(), changes.month), (t) => ({ ...t, planned: { ...t.planned, [id]: line.amount } }))
      lineIds.set(line.name, id)
    }
    const line = (id: string | undefined) => (id?.startsWith(NEW_LINE) ? (lineIds.get(id.slice(NEW_LINE.length)) ?? lineOf(id, state(), changes.month)) : id)
    for (const rule of changes.rules) {
      if (sameRule(rule, state(), changes.month)) continue
      const { plannedId: target, ...condition } = rule
      const plannedId = line(target)
      state().addRule({ ...condition, ...(plannedId ? { plannedId } : {}) })
    }
    for (const { o, t } of operations) {
      if (o.categoryId !== undefined) state().assign(t.id, o.categoryId)
      if (o.plannedId !== undefined) state().linkPlanned(t.id, line(o.plannedId) ?? NOT_PLANNED)
      if (o.exceptional === false && ledger().exceptionalIds.includes(t.id)) ledger().toggleExceptional(t.id)
      if (o.smoothing !== undefined) state().smooth(t.id, o.smoothing)
      if (o.exceptional === true && !ledger().exceptionalIds.includes(t.id)) ledger().toggleExceptional(t.id)
    }
    const naming = operations.flatMap(({ o, t }) =>
      o.label !== undefined || o.description !== undefined
        ? [{ txId: t.id, ...(o.label !== undefined ? { label: o.label } : {}), ...(o.description !== undefined ? { description: o.description } : {}) }]
        : [],
    )
    if (naming.length) ledger().nameMany(naming)
    haptic('success')

    toastUndo(`${changes.title} : appliqué`, () => {
      restoreSettings(snapshot)
      for (const b of before) {
        if ((state().assignments[b.id] ?? null) !== b.assignment) state().assign(b.id, b.assignment)
        if ((state().plannedLinks[b.id] ?? null) !== b.planned) state().linkPlanned(b.id, b.planned)
        if (ledger().exceptionalIds.includes(b.id) !== b.exceptional) ledger().toggleExceptional(b.id)
        if ((state().smoothing[b.id] ?? null) !== b.smoothing) state().smooth(b.id, b.smoothing)
      }
      if (naming.length) ledger().nameMany(before.map((b) => ({ txId: b.id, label: b.label, description: b.description })))
    })
  }

  const shown = expanded ? operations : operations.slice(0, FOLDED)
  return (
    <div className="overflow-hidden rounded-xl border border-ai/25 bg-card">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-2.5 text-xs">
        <span className="min-w-0 truncate font-medium text-foreground">{changes.title}</span>
        {done ? (
          <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
            <Check className="size-3.5" aria-hidden />
            Appliqué
          </span>
        ) : (
          <Button size="sm" onClick={apply} className="h-7 shrink-0 bg-ai text-ai-foreground hover:bg-ai/85">
            Appliquer
          </Button>
        )}
      </div>
      <ul className="divide-y text-sm">
        {changes.lines.map((l) => (
          <li key={`line:${l.name}`} className="px-4 py-2.5">
            <p className="truncate">Nouvelle ligne « {l.name} »</p>
            <p className="text-xs text-muted-foreground">
              <span className="num">{formatEur(l.amount)}</span> par {l.yearly ? 'an' : 'mois'}
            </p>
          </li>
        ))}
        {changes.rules.map((r, i) => (
          <li key={`rule:${i}`} className="px-4 py-2.5">
            <p className="truncate">Règle {ruleCondition(r, settings.accounts)}</p>
            <p className="truncate text-xs text-muted-foreground">
              {r.amount !== undefined && (
                <>
                  <Amount cents={r.amount} sign /> ·{' '}
                </>
              )}
              → {categoryName(r.categoryId)}
              {r.plannedId && <> · ligne {lineName(r.plannedId)}</>}
            </p>
          </li>
        ))}
        {shown.map(({ o, t }) => (
          <li key={o.ref} className="flex items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate">{shownLabel(t)}</p>
              <p className="truncate text-xs text-muted-foreground">
                <span className="num">{formatDay(t.date)}</span> · {describe(o)}
              </p>
            </div>
            <Amount cents={t.amount} tone="auto" className="shrink-0 text-sm" />
          </li>
        ))}
      </ul>
      {operations.length > FOLDED && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="flex w-full items-center justify-center gap-1 border-t py-2.5 text-xs text-ai transition-colors hover:bg-ai/5"
        >
          {expanded ? 'Replier' : `Voir les ${operations.length - FOLDED} autres`}
          <ChevronDown className={cn('size-3.5 transition-transform', expanded && 'rotate-180')} aria-hidden />
        </button>
      )}
    </div>
  )
}
