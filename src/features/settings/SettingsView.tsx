import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Amount } from '@/components/Amount'
import { inputClass, MoneyInput } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { formatMonth } from '@/domain/budgetMonth'
import { formatEur } from '@/domain/money'
import {
  type Category,
  cushionTarget,
  FALLBACK,
  type Line,
  type Rule,
  type Targets,
  targetsFor,
} from '@/domain/settings'
import { cn } from '@/lib/utils'
import { PasskeySection } from '@/features/auth/PasskeySection'
import { useAi } from '@/store/ai'
import { useSettings } from '@/store/settings'

export function SettingsView({ month }: { month: string }) {
  const settings = useSettings()
  const targets = targetsFor(settings, month)
  const setTarget = (change: (t: Targets) => Targets) => settings.setTargets(month, change)
  const monthLabel = formatMonth(month).toLowerCase()
  const manualCount = Object.keys(settings.assignments).length
  const cushion = cushionTarget(settings, targets)

  return (
    <div className="space-y-8">
      <Section
        title="Cibles mensuelles"
        hint={`Toute modification s'applique à partir de ${monthLabel} ; les mois antérieurs gardent leurs cibles.`}
      >
        <Field label="Salaire net">
          <MoneyInput value={targets.salary} onChange={(v) => setTarget((t) => ({ ...t, salary: v }))} />
        </Field>
        <Field label="Enveloppe carte Trade Republic">
          <MoneyInput value={targets.envelope} onChange={(v) => setTarget((t) => ({ ...t, envelope: v }))} />
        </Field>
        <Field
          label="dont courses"
          note={`Sorties et plaisirs : ${formatEur(targets.envelope - targets.envelopeGroceries)}`}
        >
          <MoneyInput
            value={targets.envelopeGroceries}
            onChange={(v) => setTarget((t) => ({ ...t, envelopeGroceries: v }))}
          />
        </Field>
        <Field label="DCA PEA">
          <MoneyInput value={targets.dca} onChange={(v) => setTarget((t) => ({ ...t, dca: v }))} />
        </Field>
        <Field label="Provision Livret A">
          <MoneyInput
            value={targets.livretProvision}
            onChange={(v) => setTarget((t) => ({ ...t, livretProvision: v }))}
          />
        </Field>
        <Field label="Coussin BoursoBank qui en résulte">
          <Amount cents={cushion} className={cn('pr-3 text-sm', cushion < 0 && 'text-loss')} />
        </Field>
      </Section>

      <Section
        title="Postes planifiés"
        hint="Dépenses attendues chaque mois sur le compte courant. Leur cible est retirée du coussin ; tout le reste du compte courant compte comme imprévu."
      >
        {settings.lines.map((line) => (
          <LineRow
            key={line.id}
            line={line}
            target={targets.lines[line.id] ?? 0}
            onTarget={(v) => setTarget((t) => ({ ...t, lines: { ...t.lines, [line.id]: v } }))}
          />
        ))}
        <AddLine />
      </Section>

      <Section
        title="Catégories"
        hint="Thèmes communs à tous les comptes. Une dépense de restaurant est un resto, qu'elle passe par la carte ou par le compte courant."
      >
        {settings.categories.map((c) => (
          <CategoryRow key={c.id} category={c} />
        ))}
        <AddCategory />
      </Section>

      <Section
        title="Règles de classement"
        hint="La première règle qui correspond l'emporte ; un classement manuel passe toujours devant."
      >
        <AddRule />
        {settings.rules.map((rule) => (
          <RuleRow key={rule.id} rule={rule} />
        ))}
      </Section>

      <PasskeySection />

      <Section
        title="Données enregistrées"
        hint="Classements, catégories et règles sont conservés sur cet appareil à part des relevés : effacer puis réimporter un relevé les retrouve intacts."
      >
        <div className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
          <span>
            Classements manuels <span className="num text-muted-foreground">· {manualCount}</span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={manualCount === 0}
            onClick={() => {
              if (window.confirm(`Effacer les ${manualCount} classements manuels ? Les règles restent en place.`)) {
                settings.clearAssignments()
                useAi.getState().forgetReviewed()
              }
            }}
          >
            Effacer
          </Button>
        </div>
        <div className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
          <span>Cibles, postes, catégories, règles et classements</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (window.confirm('Tout rétablir par défaut ? Les classements manuels seront perdus.')) {
                settings.reset()
                useAi.getState().forgetReviewed()
              }
            }}
          >
            Tout rétablir par défaut
          </Button>
        </div>
      </Section>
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
    <div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
      <NameInput label="Nom du poste" value={line.name} onChange={(name) => update(line.id, { name })} />
      <TargetSelect
        categoriesOnly
        value={line.categoryId}
        onChange={(categoryId) => update(line.id, { categoryId })}
      />
      <MoneyInput value={target} onChange={onTarget} label={`Cible de ${line.name}`} />
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Supprimer ${line.name}`}
        className="text-muted-foreground"
        onClick={() => {
          if (window.confirm(`Supprimer le poste « ${line.name} » et ses règles ?`)) remove(line.id)
        }}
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
      className="flex flex-wrap items-center gap-2 px-3 py-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        if (!name.trim()) return
        add(name.trim(), categoryId)
        setName('')
      }}
    >
      <input
        aria-label="Nouveau poste"
        placeholder="Nouveau poste planifié"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className={cn(inputClass, 'min-w-0 flex-1')}
      />
      <TargetSelect categoriesOnly value={categoryId} onChange={setCategoryId} />
      <Button type="submit" variant="secondary" size="sm" disabled={!name.trim()}>
        <Plus /> Ajouter
      </Button>
    </form>
  )
}

function CategoryRow({ category }: { category: Category }) {
  const rename = useSettings((s) => s.renameCategory)
  const remove = useSettings((s) => s.removeCategory)
  return (
    <div className="flex items-center gap-2 px-3 py-1.5">
      <NameInput
        label="Nom de la catégorie"
        value={category.name}
        onChange={(name) => rename(category.id, name)}
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Supprimer ${category.name}`}
        disabled={category.builtin}
        className="text-muted-foreground"
        onClick={() => {
          if (window.confirm(`Supprimer « ${category.name} » et ses règles ?`)) remove(category.id)
        }}
      >
        <Trash2 />
      </Button>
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

/** Choix d'une catégorie, ou d'un poste planifié quand `categoriesOnly` est absent. */
function TargetSelect({
  value,
  onChange,
  categoriesOnly,
}: {
  value: string
  onChange: (id: string) => void
  categoriesOnly?: boolean
}) {
  const categories = useSettings((s) => s.categories)
  const lines = useSettings((s) => s.lines)
  const options = categories.map((c) => (
    <option key={c.id} value={c.id}>
      {c.name}
    </option>
  ))
  return (
    <select
      aria-label={categoriesOnly ? 'Catégorie' : 'Catégorie ou poste'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(inputClass, 'w-44 shrink-0 cursor-pointer')}
    >
      {categoriesOnly ? (
        options
      ) : (
        <>
          <optgroup label="Catégories">{options}</optgroup>
          <optgroup label="Postes planifiés">
            {lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </optgroup>
        </>
      )}
    </select>
  )
}

/** Une règle vise un poste planifié ou une catégorie, jamais les deux. */
function ruleTarget(id: string, lines: Line[]): Pick<Rule, 'lineId' | 'categoryId'> {
  return lines.some((l) => l.id === id)
    ? { lineId: id, categoryId: undefined }
    : { categoryId: id, lineId: undefined }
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
        />
      )}
      {rule.amount !== undefined && <Amount cents={rule.amount} tone="muted" className="text-xs" />}
      <TargetSelect
        value={rule.lineId ?? rule.categoryId ?? FALLBACK}
        onChange={(id) => update(rule.id, ruleTarget(id, lines))}
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label="Supprimer la règle"
        className="text-muted-foreground"
        onClick={() => remove(rule.id)}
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
        className={cn(inputClass, 'min-w-0 flex-1')}
      />
      <TargetSelect value={target} onChange={setTarget} />
      <Button type="submit" variant="secondary" size="sm" disabled={!contains.trim()}>
        <Plus /> Ajouter
      </Button>
    </form>
  )
}

/** Champ de texte validé à la sortie ; un champ vidé reprend sa valeur. */
function NameInput({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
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
      className={cn(inputClass, 'min-w-0 flex-1')}
    />
  )
}

function Section({
  title,
  hint,
  children,
}: {
  title: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <section>
      <h2 className="text-sm font-medium">{title}</h2>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      <div className="mt-2 divide-y rounded-xl border bg-card py-1">{children}</div>
    </section>
  )
}

function Field({
  label,
  note,
  children,
}: {
  label: string
  note?: string
  children: React.ReactNode
}) {
  return (
    <label className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
      <span>
        {label}
        {note && <span className="block text-xs text-muted-foreground">{note}</span>}
      </span>
      {children}
    </label>
  )
}
