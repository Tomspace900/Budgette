import { useAuthActions } from '@convex-dev/auth/react'
import { CalendarDays, LogOut, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import { CategoryIcon, ICON_COMPONENTS } from '@/components/CategoryIcon'
import { CategoryPicker } from '@/components/CategoryPicker'
import { inputClass, MoneyInput } from '@/components/MoneyInput'
import { Picker } from '@/components/Picker'
import { Button } from '@/components/ui/button'
import { formatMonth, shiftMonth } from '@/domain/budgetMonth'
import {
  CATEGORY_COLORS,
  CATEGORY_ICONS,
  type CategoryColor,
  categoryColor,
  categoryStyle,
} from '@/domain/categoryStyle'
import { monthsOf } from '@/domain/months'
import { todayIso } from '@/domain/pace'
import { normalize } from '@/domain/search'
import {
  type Category,
  cushionTarget,
  FALLBACK,
  type Line,
  type Rule,
  type Targets,
  targetsFor,
} from '@/domain/settings'
import { PasskeySection } from '@/features/auth/PasskeySection'
import { GeminiConnection } from '@/features/copilot/GeminiConnection'
import { BackupSection, ImportHistory } from '@/features/import/ImportView'
import { isDemo } from '@/lib/convex'
import { hapticsSupported } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { useAi } from '@/store/ai'
import { confirm } from '@/store/confirm'
import { useLedger } from '@/store/ledger'
import { restoreSettings, snapshotSettings, useSettings } from '@/store/settings'
import { toastUndo } from '@/store/toast'
import { useUi } from '@/store/ui'

const TABS = [
  { id: 'budget', label: 'Budget' },
  { id: 'categories', label: 'Catégories' },
  { id: 'rules', label: 'Règles' },
  { id: 'data', label: 'Données' },
  { id: 'account', label: 'Compte' },
] as const
type Tab = (typeof TABS)[number]['id']

export function SettingsView() {
  const [tab, setTab] = useState<Tab>('budget')
  return (
    <div className="space-y-6">
      <div role="tablist" aria-label="Réglages" className="flex gap-1 rounded-xl border bg-card p-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'h-8 flex-auto rounded-lg px-2 text-[13px] whitespace-nowrap transition-colors active:scale-[0.98] sm:flex-1 sm:text-sm',
              tab === t.id ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'budget' && <BudgetTab />}
      {tab === 'categories' && <CategoriesTab />}
      {tab === 'rules' && <RulesTab />}
      {tab === 'data' && <DataTab />}
      {tab === 'account' && <AccountTab />}
    </div>
  )
}

/**
 * Mois proposés pour dater une modification du budget : ceux des relevés, le mois en cours et
 * les deux suivants, du plus récent au plus ancien.
 */
function budgetMonths(dataMonths: string[], current: string): string[] {
  const all = new Set([...dataMonths, current, shiftMonth(current, 1), shiftMonth(current, 2)])
  return [...all].sort().reverse()
}

/** Le budget du mois, lu comme une soustraction : du salaire à ce qui reste sur le compte courant. */
function BudgetTab() {
  const settings = useSettings()
  const transactions = useLedger((s) => s.transactions)
  const current = todayIso().slice(0, 7)
  // Une modification vaut à partir du mois en cours, sauf choix explicite d'un autre mois.
  const [month, setMonth] = useState(current)
  const months = budgetMonths(monthsOf(transactions), current)
  const targets = targetsFor(settings, month)
  const setTarget = (change: (t: Targets) => Targets) => settings.setTargets(month, change)
  const cushion = cushionTarget(settings, targets)
  const planned = settings.lines.reduce((s, l) => s + (targets.lines[l.id] ?? 0), 0)
  const groceries = targets.envelopeGroceries
  const outings = targets.envelope - targets.envelopeGroceries

  return (
    <Section
      title="Budget du mois"
      hint="Une modification vaut pour le mois choisi et les suivants ; les mois antérieurs gardent leur budget."
      action={
        <Picker
          label="Mois à partir duquel le budget s'applique"
          value={month}
          onChange={setMonth}
          options={months.map((m) => ({
            value: m,
            label: `À partir de ${formatMonth(m).toLowerCase()}`,
            icon: <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />,
          }))}
          className="w-auto"
        />
      }
    >
      <Step sign="+" label="Salaire net">
        <MoneyInput label="Salaire net" value={targets.salary} onChange={(v) => setTarget((t) => ({ ...t, salary: v }))} />
      </Step>

      <Step sign="−" label="Dépenses prévues" note="Attendues chaque mois sur le compte courant : loyer, abonnements…">
        <Amount cents={planned} className="pr-3 text-sm" />
      </Step>
      <div className="space-y-2 pb-2 pl-3 sm:space-y-1 sm:pl-9">
        {settings.lines.map((line) => (
          <LineRow
            key={line.id}
            line={line}
            target={targets.lines[line.id] ?? 0}
            onTarget={(v) => setTarget((t) => ({ ...t, lines: { ...t.lines, [line.id]: v } }))}
          />
        ))}
        <AddLine />
      </div>

      <Step sign="−" label="Courses" note="Payées avec la carte">
        <MoneyInput
          label="Courses"
          value={groceries}
          onChange={(v) => setTarget((t) => ({ ...t, envelopeGroceries: v, envelope: v + outings }))}
        />
      </Step>
      <Step sign="−" label="Sorties" note="Restos, loisirs, shopping : tout le reste de la carte">
        <MoneyInput
          label="Sorties"
          value={outings}
          onChange={(v) => setTarget((t) => ({ ...t, envelope: groceries + v }))}
        />
      </Step>
      <Step sign="−" label="Investissement (PEA)">
        <MoneyInput label="Investissement (PEA)" value={targets.dca} onChange={(v) => setTarget((t) => ({ ...t, dca: v }))} />
      </Step>
      <Step sign="−" label="Épargne Livret A">
        <MoneyInput
          label="Épargne Livret A"
          value={targets.livretProvision}
          onChange={(v) => setTarget((t) => ({ ...t, livretProvision: v }))}
        />
      </Step>
      <Step sign="=" label="Marge" note="Ce qui reste sur le compte courant ; tout débit imprévu l'entame" strong>
        <Amount cents={cushion} className={cn('pr-3 text-sm font-medium', cushion < 0 && 'text-loss')} />
      </Step>
    </Section>
  )
}

function Step({
  sign,
  label,
  note,
  strong,
  children,
}: {
  sign: '+' | '−' | '='
  label: string
  note?: string
  strong?: boolean
  children: React.ReactNode
}) {
  return (
    <div className={cn('flex items-center gap-3 px-3 py-2 text-sm', strong && 'border-t')}>
      <span className="num w-3 shrink-0 text-center text-muted-foreground" aria-hidden>
        {sign}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn(strong && 'font-medium')}>{label}</span>
        {note && <span className="block text-xs text-muted-foreground">{note}</span>}
      </span>
      {children}
    </div>
  )
}

function LineRow({
  line,
  target,
  onTarget,
}: {
  line: Line
  target: number
  onTarget: (cents: number) => void
}) {
  const update = useSettings((s) => s.updateLine)
  const remove = useSettings((s) => s.removeLine)
  return (
    <div className="flex flex-wrap items-center gap-2 pr-3">
      <NameInput
        label="Nom de la dépense prévue"
        value={line.name}
        onChange={(name) => update(line.id, { name })}
        className="basis-full sm:basis-0"
      />
      <CategoryPicker
        label={`Catégorie de ${line.name}`}
        value={line.categoryId}
        onChange={(categoryId) => update(line.id, { categoryId })}
        className="min-w-0 flex-1 sm:w-44 sm:flex-none"
      />
      <MoneyInput value={target} onChange={onTarget} label={`Montant prévu pour ${line.name}`} />
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Supprimer ${line.name}`}
        className="text-muted-foreground"
        onClick={() => removeWithUndo(`« ${line.name} » supprimée`, () => remove(line.id))}
      >
        <Trash2 />
      </Button>
    </div>
  )
}

function AddLine() {
  const add = useSettings((s) => s.addLine)
  const [name, setName] = useState('')
  const [categoryId, setCategoryId] = useState(FALLBACK)
  return (
    <form
      className="flex flex-wrap items-center gap-2 pr-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (!name.trim()) return
        add(name.trim(), categoryId)
        setName('')
      }}
    >
      <input
        aria-label="Nouvelle dépense prévue"
        placeholder="Nouvelle dépense prévue"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className={cn(inputClass, 'min-w-0 flex-1 basis-full sm:basis-0')}
      />
      <CategoryPicker
        label="Catégorie de la nouvelle dépense prévue"
        value={categoryId}
        onChange={setCategoryId}
        className="min-w-0 flex-1 sm:w-44 sm:flex-none"
      />
      <Button type="submit" variant="secondary" size="sm" disabled={!name.trim()}>
        <Plus /> Ajouter
      </Button>
    </form>
  )
}

function CategoriesTab() {
  const categories = useSettings((s) => s.categories)
  return (
    <Section
      title="Catégories"
      hint="Thèmes communs à tous les comptes. Cliquez sur l'icône d'une catégorie pour changer son icône ou sa couleur."
    >
      {categories.map((c) => (
        <CategoryRow key={c.id} category={c} />
      ))}
      <AddCategory />
    </Section>
  )
}

function CategoryRow({ category }: { category: Category }) {
  const update = useSettings((s) => s.updateCategory)
  const remove = useSettings((s) => s.removeCategory)
  const [editing, setEditing] = useState(false)
  const style = categoryStyle(category)
  return (
    <div className="px-3 py-1.5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={editing}
          aria-label={`Icône et couleur de ${category.name}`}
          onClick={() => setEditing((v) => !v)}
          className="grid size-8 shrink-0 place-items-center rounded-lg border transition-colors hover:bg-accent"
        >
          <CategoryIcon category={category} className="size-4" />
        </button>
        <NameInput
          label="Nom de la catégorie"
          value={category.name}
          onChange={(name) => update(category.id, { name })}
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Supprimer ${category.name}`}
          disabled={category.builtin}
          className="text-muted-foreground"
          onClick={() => removeWithUndo(`« ${category.name} » supprimée`, () => remove(category.id))}
        >
          <Trash2 />
        </Button>
      </div>
      {editing && (
        <div className="mt-2 space-y-2 rounded-lg border p-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Couleur">
            {(Object.keys(CATEGORY_COLORS) as CategoryColor[]).map((color) => (
              <button
                key={color}
                type="button"
                aria-label={`Couleur ${color}`}
                aria-pressed={style.color === color}
                onClick={() => update(category.id, { color })}
                className={cn(
                  'size-6 rounded-full border-2 transition-transform active:scale-90',
                  style.color === color ? 'border-foreground' : 'border-transparent',
                )}
                style={{ backgroundColor: categoryColor(color) }}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Icône">
            {CATEGORY_ICONS.map((icon) => {
              const Icon = ICON_COMPONENTS[icon]
              return (
                <button
                  key={icon}
                  type="button"
                  aria-label={`Icône ${icon}`}
                  aria-pressed={style.icon === icon}
                  onClick={() => update(category.id, { icon })}
                  className={cn(
                    'grid size-8 place-items-center rounded-lg border transition-colors hover:bg-accent',
                    style.icon === icon ? 'border-foreground/40 bg-secondary' : 'border-transparent',
                  )}
                >
                  <Icon className="size-4" style={{ color: categoryColor(style.color) }} aria-hidden />
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

function AddCategory() {
  const add = useSettings((s) => s.addCategory)
  const [name, setName] = useState('')
  return (
    <form
      className="flex items-center gap-2 px-3 py-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        if (!name.trim()) return
        add(name.trim())
        setName('')
      }}
    >
      <input
        aria-label="Nouvelle catégorie"
        placeholder="Nouvelle catégorie"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className={cn(inputClass, 'min-w-0 flex-1')}
      />
      <Button type="submit" variant="secondary" size="sm" disabled={!name.trim()}>
        <Plus /> Ajouter
      </Button>
    </form>
  )
}

/** Une règle vise une dépense prévue ou une catégorie, jamais les deux. */
function ruleTarget(id: string, lines: Line[]): Pick<Rule, 'lineId' | 'categoryId'> {
  return lines.some((l) => l.id === id)
    ? { lineId: id, categoryId: undefined }
    : { categoryId: id, lineId: undefined }
}

/** Les règles fournies avec l'application portent un identifiant en « r- ». */
const isBuiltinRule = (rule: Rule) => rule.id.startsWith('r-')

function RulesTab() {
  const settings = useSettings()
  const [filter, setFilter] = useState('')
  const names = new Map<string, string>([
    ...settings.categories.map((c) => [c.id, c.name] as const),
    ...settings.lines.map((l) => [l.id, l.name] as const),
  ])
  const words = normalize(filter).split(/\s+/).filter(Boolean)
  const visible = settings.rules.filter((rule) => {
    const text = normalize(
      `${rule.contains ?? ''} ${rule.mcc?.join(' ') ?? ''} ${names.get(rule.lineId ?? rule.categoryId ?? '') ?? ''}`,
    )
    return words.every((w) => text.includes(w))
  })
  const mine = visible.filter((r) => !isBuiltinRule(r))
  const builtin = visible.filter(isBuiltinRule)

  return (
    <div className="space-y-6">
      <Section
        title="Nouvelle règle"
        hint="La première règle qui correspond l'emporte, les vôtres d'abord ; un classement manuel passe toujours devant."
      >
        <AddRule />
      </Section>

      <input
        type="search"
        aria-label="Filtrer les règles"
        placeholder={`Filtrer les ${settings.rules.length} règles par libellé ou catégorie…`}
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        className={cn(inputClass, 'h-9 w-full')}
      />

      <Section title={`Vos règles · ${mine.length}`}>
        {mine.map((rule) => (
          <RuleRow key={rule.id} rule={rule} />
        ))}
        {mine.length === 0 && (
          <p className="px-3 py-2 text-sm text-muted-foreground">
            {words.length > 0
              ? 'Aucune de vos règles ne correspond.'
              : 'Aucune pour l’instant. Reclassez une opération puis choisissez « Toujours pour… », ou créez-en une ci-dessus.'}
          </p>
        )}
      </Section>

      <Section title={`Règles fournies · ${builtin.length}`} hint="Enseignes et codes marchands courants. Modifiables et supprimables.">
        {builtin.map((rule) => (
          <RuleRow key={rule.id} rule={rule} />
        ))}
        {builtin.length === 0 && (
          <p className="px-3 py-2 text-sm text-muted-foreground">Aucune règle fournie ne correspond.</p>
        )}
      </Section>
    </div>
  )
}

function RuleRow({ rule }: { rule: Rule }) {
  const lines = useSettings((s) => s.lines)
  const update = useSettings((s) => s.updateRule)
  const remove = useSettings((s) => s.removeRule)
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
      {rule.mcc ? (
        <p className="min-w-0 flex-1 truncate px-2 text-sm text-muted-foreground">
          Code marchand <span className="num">{rule.mcc.join(', ')}</span>
        </p>
      ) : (
        <NameInput
          label="Le libellé contient"
          value={rule.contains ?? ''}
          onChange={(contains) => update(rule.id, { contains })}
          className="basis-full sm:basis-0"
        />
      )}
      {rule.amount !== undefined && <Amount cents={rule.amount} tone="muted" className="text-xs" />}
      <CategoryPicker
        withLines
        label="Catégorie ou dépense prévue de la règle"
        value={rule.lineId ?? rule.categoryId ?? FALLBACK}
        onChange={(id) => update(rule.id, ruleTarget(id, lines))}
        className="min-w-0 flex-1 sm:w-44 sm:flex-none"
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label="Supprimer la règle"
        className="text-muted-foreground"
        onClick={() => removeWithUndo('Règle supprimée', () => remove(rule.id))}
      >
        <Trash2 />
      </Button>
    </div>
  )
}

function AddRule() {
  const categories = useSettings((s) => s.categories)
  const lines = useSettings((s) => s.lines)
  const add = useSettings((s) => s.addRule)
  const [contains, setContains] = useState('')
  const [target, setTarget] = useState(categories[0]?.id ?? FALLBACK)
  return (
    <form
      className="flex flex-wrap items-center gap-2 px-3 py-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        if (!contains.trim()) return
        add({ contains: contains.trim(), ...ruleTarget(target, lines) })
        setContains('')
      }}
    >
      <input
        aria-label="Si le libellé contient"
        placeholder="Si le libellé contient…"
        value={contains}
        onChange={(e) => setContains(e.target.value)}
        className={cn(inputClass, 'min-w-0 flex-1 basis-full sm:basis-0')}
      />
      <CategoryPicker
        withLines
        label="Catégorie ou dépense prévue de la nouvelle règle"
        value={target}
        onChange={setTarget}
        className="min-w-0 flex-1 sm:w-44 sm:flex-none"
      />
      <Button type="submit" variant="secondary" size="sm" disabled={!contains.trim()}>
        <Plus /> Ajouter
      </Button>
    </form>
  )
}

/** Relevés importés, sauvegardes et remise à zéro. */
function DataTab() {
  const settings = useSettings()
  const manualCount = Object.keys(settings.assignments).length
  return (
    <div className="space-y-8">
      <ImportHistory />
      <BackupSection />
      <Section
        title="Données enregistrées"
        hint="Classements, catégories et règles sont conservés à part des relevés : effacer puis réimporter un relevé les retrouve intacts."
      >
        <div className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
          <span>
            Classements manuels <span className="num text-muted-foreground">· {manualCount}</span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={manualCount === 0}
            onClick={async () => {
              const confirmed = await confirm({
                title: `Effacer les ${manualCount} classements manuels ?`,
                description: 'Les règles restent en place. Les opérations reprennent la catégorie que leur donnent les règles.',
                confirmLabel: 'Effacer',
              })
              if (!confirmed) return
              settings.clearAssignments()
              useAi.getState().forgetReviewed()
            }}
          >
            Effacer
          </Button>
        </div>
        <div className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
          <span>Budget, dépenses prévues, catégories, règles et classements</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              const confirmed = await confirm({
                title: 'Tout rétablir par défaut ?',
                description: 'Le budget repart de zéro, les catégories et règles reprennent leur état d’origine et les classements manuels sont perdus.',
                confirmLabel: 'Tout rétablir',
              })
              if (!confirmed) return
              settings.reset()
              useAi.getState().forgetReviewed()
            }}
          >
            Tout rétablir par défaut
          </Button>
        </div>
      </Section>
    </div>
  )
}

function AccountTab() {
  const ui = useUi()
  const { signOut } = useAuthActions()
  const [updating, setUpdating] = useState(false)
  // Récupère la dernière version publiée et recharge l'app dessus.
  const checkForUpdate = async () => {
    setUpdating(true)
    try {
      const registration = await navigator.serviceWorker?.getRegistration()
      await registration?.update()
    } finally {
      window.location.reload()
    }
  }
  return (
    <div className="space-y-8">
      {!isDemo && <PasskeySection />}
      {!isDemo && <GeminiConnection />}
      <Section title="Cet appareil" hint="Préférences propres à ce téléphone ou cet ordinateur, non synchronisées.">
        <label className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <span>
            Retours haptiques
            <span className="block text-xs text-muted-foreground">
              {hapticsSupported
                ? 'Une vibration brève à chaque appui, plus marquée pour un import réussi ou une erreur.'
                : 'Indisponibles ici : ce navigateur ne permet pas aux sites de faire vibrer l’appareil.'}
            </span>
          </span>
          <input
            type="checkbox"
            disabled={!hapticsSupported}
            checked={hapticsSupported && ui.haptics}
            onChange={(e) => ui.setHaptics(e.target.checked)}
            className="size-4 accent-foreground"
          />
        </label>
        <label className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <span>
            Mode discret
            <span className="block text-xs text-muted-foreground">Floute tous les montants à l'écran.</span>
          </span>
          <input
            type="checkbox"
            checked={ui.discreet}
            onChange={ui.toggleDiscreet}
            className="size-4 accent-foreground"
          />
        </label>
        <div className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <span>
            Version
            <span className="num block text-xs text-muted-foreground">
              {__BUILD__.commit} · {new Date(__BUILD__.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
            </span>
          </span>
          <Button variant="ghost" size="sm" disabled={updating} onClick={checkForUpdate}>
            {updating ? 'Vérification…' : 'Mettre à jour'}
          </Button>
        </div>
      </Section>
      <Button variant="secondary" onClick={() => void signOut()}>
        <LogOut /> Se déconnecter
      </Button>
    </div>
  )
}

/** Supprime tout de suite et propose de revenir en arrière, plutôt que de demander confirmation. */
function removeWithUndo(message: string, remove: () => void) {
  const snapshot = snapshotSettings()
  remove()
  toastUndo(message, () => restoreSettings(snapshot))
}

/** Champ de texte validé à la sortie ; un champ vidé reprend sa valeur. */
function NameInput({
  label,
  value,
  onChange,
  className,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  className?: string
}) {
  return (
    <input
      // La clé réinitialise le champ quand la valeur change ailleurs.
      key={value}
      aria-label={label}
      defaultValue={value}
      onBlur={(e) => {
        const next = e.target.value.trim()
        if (next && next !== value) onChange(next)
        else e.target.value = value
      }}
      className={cn(inputClass, 'min-w-0 flex-1', className)}
    />
  )
}

function Section({
  title,
  hint,
  action,
  children,
}: {
  title: string
  hint?: string
  /** Contrôle aligné à droite du titre. */
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="text-sm font-medium">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      <div className="mt-2 divide-y rounded-xl border bg-card py-1">{children}</div>
    </section>
  )
}
