import { CalendarClock, CalendarRange, RotateCcw, Search, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { CategoryIcon } from '@/components/CategoryIcon'
import { inputClass } from '@/components/MoneyInput'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { accountOf, KIND_LABEL } from '@/domain/accounts'
import { smoothingOf } from '@/domain/budget'
import {
  matchingRules,
  natureOf,
  NOT_PLANNED,
  resolveCategory,
  type Rule,
  ruleCondition,
  ruleKind,
  ruleMatches,
  type Settings,
} from '@/domain/settings'
import type { Transaction } from '@/domain/types'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { restoreSettings, snapshotSettings, useSettings } from '@/store/settings'
import { toast, toastUndo } from '@/store/toast'
import { closeTransaction, useTransactionSheet } from '@/store/transactionSheet'
import { AddRow, ListRow } from '@/features/settings/parts'
import { RulePanel } from '@/features/settings/RulePanel'
import { cn } from '@/lib/utils'

const AUTO = '__auto'
const plannedIcon = <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />

/**
 * Détail d'une opération : son classement (catégorie, dépense prévue, règle), sa place dans le
 * budget (du mois, lissée, exceptionnelle), puis ses détails bancaires.
 * Un seul exemplaire dans l'app, ouvert depuis n'importe quelle liste.
 */
export function TransactionSheet({ onSearch }: { onSearch: (query: string) => void }) {
  const { id, open } = useTransactionSheet()
  const t = useLedger((s) => s.transactions.find((x) => x.id === id))
  return (
    <Panel
      open={open && !!t}
      onClose={closeTransaction}
      title={t?.label}
      description={t && formatLongDate(t.date)}
      header={
        t && (
          <Amount
            cents={t.amount}
            sign
            tone={t.flow === 'internal' ? 'muted' : 'auto'}
            className="mt-2 block text-3xl font-medium"
          />
        )
      }
    >
      {/* La clé remet les choix du volet à zéro pour chaque opération ouverte. */}
      {t && <Detail key={t.id} t={t} onSearch={onSearch} />}
    </Panel>
  )
}

function Detail({ t, onSearch }: { t: Transaction; onSearch: (query: string) => void }) {
  const settings = useSettings()
  const exceptional = useLedger((s) => s.exceptionalIds.includes(t.id))
  const toggleExceptional = useLedger((s) => s.toggleExceptional)
  const fromAi = useAi((s) => s.acceptedIds.includes(t.id))
  const resolution = resolveCategory(t, settings)
  const internal = t.flow === 'internal'
  const detected = resolution.source === 'detected'
  // Seule une dépense se rattache à une dépense prévue ou se lisse, quel que soit le compte.
  const isExpense = natureOf(resolution.categoryId, settings) === 'expense'
  const canFlag = isExpense
  const smoothMonths = settings.smoothing[t.id]
  // Le paiement d'une dépense annuelle se lisse de lui-même sur les mois qu'il couvre.
  const autoMonths = smoothMonths === undefined ? smoothingOf(t, settings) : undefined
  const shownMonths = smoothMonths ?? autoMonths
  const treatment: Treatment = exceptional ? 'exceptional' : shownMonths !== undefined ? 'smoothed' : 'month'
  // Exceptionnelle et lissée s'excluent : passer de l'une à l'autre retire la première.
  const setTreatment = (next: Treatment) => {
    if (next === treatment) return
    if (exceptional) toggleExceptional(t.id)
    if (smoothMonths !== undefined && next !== 'smoothed') settings.smooth(t.id, null)
    if (next === 'exceptional') toggleExceptional(t.id)
    if (next === 'smoothed' && autoMonths === undefined) settings.smooth(t.id, DEFAULT_SMOOTHING)
  }
  const plannedManual = settings.plannedLinks[t.id] !== undefined

  // La règle prend le relais des choix manuels de l'opération, si elle s'y applique.
  const handOverToRule = (rule: Omit<Rule, 'id'>) => {
    if (!ruleMatches(t, rule)) return
    useSettings.getState().assign(t.id, null)
    if (useSettings.getState().plannedLinks[t.id] !== undefined) useSettings.getState().linkPlanned(t.id, null)
  }
  const createRule = () => {
    const current = resolveCategory(t, useSettings.getState())
    const snapshot = snapshotSettings()
    const rule = { contains: t.label, categoryId: current.categoryId, ...(current.plannedId ? { plannedId: current.plannedId } : {}) }
    useSettings.getState().addRule(rule)
    handOverToRule(rule)
    toastUndo(`Règle créée pour « ${t.label} »`, () => restoreSettings(snapshot))
  }
  const [ruleOpen, setRuleOpen] = useState(false)
  const [ruleEdit, setRuleEdit] = useState<Rule | null>(null)
  const openRule = (rule: Rule | null) => {
    setRuleEdit(rule)
    setRuleOpen(true)
  }
  const matches = matchingRules(t, settings)
  // Ce que fait une règle qui correspond : classer, rattacher, ou rien (et pourquoi). La catégorie
  // se lit déjà dans son icône et dans le champ au-dessus.
  const ruleEffect = (category: boolean, planned: boolean): string => {
    if (category && planned) return 'classe et rattache'
    if (category) return 'classe'
    if (planned) return 'rattache'
    return resolution.source === 'manual' ? 'sans effet, choix manuel' : 'écartée, moins précise'
  }
  const offerRule = (what: string) =>
    // La règle est proposée au moment où elle sert, puis disparaît avec le toast.
    toast(`« ${t.label} » ${what}`, { action: { label: 'Toujours', run: createRule } })

  const reclassify = (target: string) => {
    if (target === AUTO) return settings.assign(t.id, null)
    settings.assign(t.id, target)
    offerRule(`classée en ${settings.categories.find((c) => c.id === target)?.name}`)
  }
  const relink = (target: string) => {
    if (target === AUTO) return settings.linkPlanned(t.id, null)
    settings.linkPlanned(t.id, target)
    const name = settings.planned.find((p) => p.id === target)?.name
    offerRule(name ? `rattachée à ${name}` : 'détachée des dépenses prévues')
  }
  const backToRules = {
    value: AUTO,
    label: 'Revenir à l’automatique',
    icon: <RotateCcw className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
    group: 'Classement',
  }

  const categoryNote =
    resolution.source === 'rule'
      ? ruleReason(settings.rules.find((r) => r.id === resolution.ruleId), t)
      : resolution.source === 'manual'
        ? 'choisie à la main'
        : detected
          ? detectedReason(t, settings)
          : 'à classer'

  return (
    <div className="space-y-6 p-4">
      <div className="space-y-4">
        <Field
          label="Catégorie"
          note={
            <>
              {categoryNote}
              {resolution.source === 'manual' && fromAi && (
                <Sparkles className="ml-1 inline size-3 text-ai" aria-label="proposée par Gemini" />
              )}
            </>
          }
        >
          <CategoryPicker
            label={`Catégorie de ${t.label}`}
            value={resolution.categoryId}
            onChange={reclassify}
            className="h-10 w-full"
            after={resolution.source === 'manual' ? [backToRules] : []}
          />
        </Field>
        {isExpense && (
          <Field
            label="Dépense prévue"
            note={plannedManual ? 'choisie à la main' : resolution.plannedId ? 'par une règle' : undefined}
          >
            <Picker
              label={`Dépense prévue de ${t.label}`}
              value={resolution.plannedId ?? NOT_PLANNED}
              onChange={relink}
              className="h-10 w-full"
              options={[
                { value: NOT_PLANNED, label: 'Aucune : budget quotidien', icon: plannedIcon },
                ...settings.planned.map((p) => ({ value: p.id, label: p.name, icon: plannedIcon })),
                ...(plannedManual ? [backToRules] : []),
              ]}
            />
          </Field>
        )}
        {canFlag && (
          <Field label="Place dans le budget">
            <div className="flex items-center gap-2">
              <Picker
                label={`Place de ${t.label} dans le budget`}
                value={treatment}
                onChange={(next) => setTreatment(next as Treatment)}
                className="h-10 min-w-0 flex-1"
                options={[
                  ...(autoMonths === undefined
                    ? [{ value: 'month', label: 'Dans le budget du mois', icon: treatmentIcon }]
                    : []),
                  { value: 'smoothed', label: 'Lissée sur plusieurs mois', icon: treatmentIcon },
                  { value: 'exceptional', label: 'Exceptionnelle, hors budget', icon: treatmentIcon },
                ]}
              />
              {treatment === 'smoothed' && (
                <label className="flex shrink-0 items-center gap-1.5 text-sm">
                  <input
                    key={shownMonths}
                    aria-label="Nombre de mois du lissage"
                    inputMode="numeric"
                    defaultValue={shownMonths}
                    onBlur={(e) => {
                      const n = Math.round(Number(e.target.value))
                      if (!Number.isInteger(n) || n < 2 || n > 60) e.target.value = String(shownMonths)
                      // Revenir à la durée de la dépense annuelle efface le choix fait sur l'opération.
                      else if (n === smoothingOf(t, { ...settings, smoothing: {} })) settings.smooth(t.id, null)
                      else if (n !== smoothMonths) settings.smooth(t.id, n)
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                    className={cn(inputClass, 'num h-10 w-14 text-right')}
                  />
                  mois
                </label>
              )}
            </div>
          </Field>
        )}
      </div>

      {!detected && (
        <Group title={matches.length > 0 ? `Règles · ${matches.length}` : 'Règles'} bare>
          <div className="divide-y">
            {matches.map(({ rule, category, planned }) => (
              <ListRow
                key={rule.id}
                icon={<CategoryIcon category={settings.categories.find((c) => c.id === rule.categoryId)} className="size-4" />}
                label={ruleCondition(rule, settings.accounts)}
                detail={`${ruleKind(rule)} · ${ruleEffect(category, planned)}`}
                trailing={rule.amount !== undefined ? <Amount cents={rule.amount} sign tone="muted" className="text-xs" /> : undefined}
                onClick={() => openRule(rule)}
              />
            ))}
            <AddRow label="Créer une règle" onClick={() => openRule(null)} />
          </div>
        </Group>
      )}
      {/* Le même volet que dans Réglages → Règles ; une règle nouvelle est préremplie d'après l'opération. */}
      <RulePanel
        open={ruleOpen}
        rule={ruleEdit}
        initial={ruleEdit ? undefined : { contains: t.label, categoryId: resolution.categoryId, plannedId: resolution.plannedId }}
        onClose={() => setRuleOpen(false)}
        onSaved={ruleEdit ? undefined : handOverToRule}
      />

      <Group title="Détails" bare>
        <dl className="divide-y text-sm">
          <Row label="Compte">{accountOf(t.account, settings.accounts).name}</Row>
          <Row label="Type">{internal ? `${KIND_LABEL[t.kind]} interne` : KIND_LABEL[t.kind]}</Row>
          {t.rawLabel !== t.label && (
            <Row label="Libellé bancaire">
              <span className="num text-xs break-all">{t.rawLabel}</span>
            </Row>
          )}
          {t.note && t.note !== t.label && <Row label="Détail">{t.note}</Row>}
        </dl>
      </Group>

      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
        onClick={() => {
          closeTransaction()
          onSearch(t.label)
        }}
      >
        <Search /> Toutes les opérations « {t.label} »
      </Button>
    </div>
  )
}

/** Bloc titré de la fiche : un titre, puis une carte. */
function Group({ title, bare, children }: { title: string; bare?: boolean; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-medium text-muted-foreground">{title}</h3>
      <div className={cn('rounded-xl border', bare ? '' : 'space-y-4 p-3')}>{children}</div>
    </section>
  )
}

/** Champ de la fiche : son libellé, d'où vient sa valeur, puis le contrôle. */
function Field({ label, note, children }: { label: string; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="flex items-baseline justify-between gap-3 text-xs">
        <span className="font-medium">{label}</span>
        {note && <span className="min-w-0 truncate text-muted-foreground">{note}</span>}
      </p>
      {children}
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-3 py-2.5">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  )
}

function formatLongDate(date: string): string {
  const text = new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Ce que l'application a reconnu dans l'opération. */
type Treatment = 'month' | 'smoothed' | 'exceptional'
/** Lissage proposé par défaut, modifiable aussitôt. */
const DEFAULT_SMOOTHING = 12
const treatmentIcon = <CalendarRange className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />

function detectedReason(t: Transaction, settings: Pick<Settings, 'accounts'>): string {
  if (t.flow === 'internal') return 'virement entre vos comptes'
  if (t.isSalary) return 'salaire reconnu'
  return `opération ${accountOf(t.account, settings.accounts).name}`
}

/** Ce qui a déclenché la règle, pour comprendre un classement inattendu. */
function ruleReason(rule: Rule | undefined, t: Transaction): string {
  if (rule?.merchant !== undefined) return 'classement mémorisé pour ce marchand'
  if (rule?.contains) return `règle « ${rule.contains} »${rule.amount !== undefined || rule.account !== undefined ? ` (${ruleKind(rule).toLowerCase()})` : ''}`
  if (rule?.mcc && t.mcc) return `code marchand ${t.mcc}`
  return rule ? `règle ${ruleKind(rule).toLowerCase()}` : 'par une règle'
}
