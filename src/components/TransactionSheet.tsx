import { CalendarRange, RotateCcw, Search, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { AccountIcon } from '@/components/AccountIcon'
import { Amount } from '@/components/Amount'
import { Button } from '@/components/ui/button'
import { CategoryIcon } from '@/components/CategoryIcon'
import { inputClass } from '@/components/MoneyInput'
import { CategoryPicker } from '@/components/CategoryPicker'
import { Panel } from '@/components/Panel'
import { Picker } from '@/components/Picker'
import { PostePicker } from '@/components/PostePicker'
import { accountOf, KIND_LABEL } from '@/domain/accounts'
import { smoothingOf } from '@/domain/budget'
import {
  envelopeAt,
  matchingRules,
  natureOf,
  NOT_PLANNED,
  plannedPoste,
  POSTE_NATURE,
  resolveCategory,
  type Rule,
  ruleCondition,
  ruleKind,
  ruleMatches,
  targetsFor,
} from '@/domain/settings'
import { DESCRIPTION_MAX, LABEL_MAX, shownLabel } from '@/domain/labels'
import type { Transaction } from '@/domain/types'
import { useTransactionDetail } from '@/data/ledger'
import { useAi } from '@/store/ai'
import { useLedger } from '@/store/ledger'
import { restoreSettings, snapshotSettings, useSettings } from '@/store/settings'
import { toast, toastUndo } from '@/store/toast'
import { closeTransaction, useTransactionSheet } from '@/store/transactionSheet'
import { AddRow, ListRow } from '@/features/settings/parts'
import { RulePanel } from '@/features/settings/RulePanel'
import { cn } from '@/lib/utils'

const AUTO = '__auto'

/**
 * Détail d'une opération : son classement (catégorie, dépense prévue, règle), sa place dans le
 * budget (du mois, lissée, exceptionnelle), puis ses détails bancaires.
 * Un seul exemplaire dans l'app, ouvert depuis n'importe quelle liste.
 */
export function TransactionSheet({ onSearch }: { onSearch: (query: string) => void }) {
  const { id, open } = useTransactionSheet()
  const { transaction: t } = useTransactionDetail(id)
  return (
    <Panel
      open={open && !!t}
      onClose={closeTransaction}
      title={t && shownLabel(t)}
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
  const account = accountOf(t.account, settings.accounts)
  const internalCategory = resolution.source === 'internal'
  // Seule une dépense se rattache à une dépense prévue ou se lisse, quel que soit le compte.
  const nature = natureOf(resolution.categoryId, settings)
  const isExpense = nature === 'expense'
  // Un rattachement ne compte que vers une ligne de même nature que la catégorie.
  const poste = plannedPoste(resolution.plannedId, settings)
  const shownPoste = poste && POSTE_NATURE[poste.kind] === nature ? poste.id : NOT_PLANNED
  const envelopeName = envelopeAt(resolution.categoryId, settings, t.budgetMonth)?.name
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
    toast(`« ${shownLabel(t)} » ${what}`, { action: { label: 'Toujours', run: createRule } })

  const reclassify = (target: string) => {
    if (target === AUTO) return settings.assign(t.id, null)
    settings.assign(t.id, target)
    offerRule(`classée en ${settings.categories.find((c) => c.id === target)?.name}`)
  }
  const relink = (target: string) => {
    if (target === AUTO) return settings.linkPlanned(t.id, null)
    settings.linkPlanned(t.id, target)
    const name = plannedPoste(target, settings)?.name
    offerRule(name ? `rattachée à ${name}` : `rattachée à ${envelopeName ?? 'aucune ligne'}`)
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
        : resolution.source === 'merchant'
          ? 'enseigne reconnue'
          : internalCategory
            ? 'virement entre vos comptes'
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
            label={`Catégorie de ${shownLabel(t)}`}
            amount={t.amount}
            value={resolution.categoryId}
            onChange={reclassify}
            className="h-10 w-full"
            after={resolution.source === 'manual' ? [backToRules] : []}
          />
        </Field>
        {nature !== 'internal' && (
          <Field
            label="Ligne du budget"
            note={plannedManual ? 'choisie à la main' : shownPoste !== NOT_PLANNED ? 'par une règle' : undefined}
          >
            <PostePicker
              label={`Ligne du budget de ${shownLabel(t)}`}
              nature={nature}
              envelopeName={envelopeName}
              value={shownPoste}
              onChange={relink}
              settings={settings}
              targets={targetsFor(settings, t.budgetMonth)}
              extra={plannedManual ? [backToRules] : []}
            />
          </Field>
        )}
        {canFlag && (
          <Field label="Prise en compte">
            <div className="flex items-center gap-2">
              <Picker
                label={`Place de ${shownLabel(t)} dans le budget`}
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

      {!internalCategory && (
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
        transaction={t}
        initial={ruleEdit ? undefined : { contains: t.label, categoryId: resolution.categoryId, plannedId: resolution.plannedId }}
        onClose={() => setRuleOpen(false)}
        onSaved={ruleEdit ? undefined : handOverToRule}
      />

      <NamingFields key={`${t.id}|${t.customLabel ?? ''}|${t.description ?? ''}`} t={t} />

      <Group title="Détails" bare>
        <dl className="divide-y text-sm">
          <Row label="Compte">
            <span className="inline-flex items-center gap-1.5">
              <AccountIcon account={account} />
              {account.name}
            </span>
          </Row>
          <Row label="Type">{internal ? `${KIND_LABEL[t.kind]} interne` : KIND_LABEL[t.kind]}</Row>
          {shownLabel(t) !== t.label && <Row label="Libellé du relevé">{t.label}</Row>}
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

/**
 * Libellé choisi et description, enregistrés en quittant le champ. Un libellé vide rend celui du
 * relevé, qui reste celui que lisent les règles.
 */
function NamingFields({ t }: { t: Transaction }) {
  const [label, setLabel] = useState(t.customLabel ?? '')
  const [description, setDescription] = useState(t.description ?? '')
  const save = () => {
    const change: { label?: string | null; description?: string | null } = {}
    if (label.trim() !== (t.customLabel ?? '')) change.label = label.trim() || null
    if (description.trim() !== (t.description ?? '')) change.description = description.trim() || null
    if (Object.keys(change).length > 0) useLedger.getState().name(t.id, change)
  }
  const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur()
  }
  return (
    <div className="space-y-4">
      <Field label="Libellé">
        <input
          aria-label="Libellé"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={save}
          onKeyDown={blurOnEnter}
          placeholder={shownLabel({ ...t, customLabel: undefined })}
          maxLength={LABEL_MAX}
          className={cn(inputClass, 'h-10 w-full')}
        />
      </Field>
      <Field label="Description">
        <input
          aria-label="Description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={save}
          onKeyDown={blurOnEnter}
          maxLength={DESCRIPTION_MAX}
          className={cn(inputClass, 'h-10 w-full')}
        />
      </Field>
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

/** Ce qui a déclenché la règle, pour comprendre un classement inattendu. */
function ruleReason(rule: Rule | undefined, t: Transaction): string {
  const detail = rule && (rule.amount !== undefined || rule.account !== undefined) ? ` (${ruleKind(rule).toLowerCase()})` : ''
  if (rule?.merchant !== undefined) return `règle « ${rule.merchant} » exactement${detail}`
  if (rule?.contains) return `règle « ${rule.contains} »${detail}`
  if (rule?.mcc && t.mcc) return `code marchand ${t.mcc}`
  return rule ? `règle ${ruleKind(rule).toLowerCase()}` : 'par une règle'
}
