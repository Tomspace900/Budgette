import { Check, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { inputClass } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Grande réponse à cocher : un appui l'ajoute ou la retire. */
export function ChoiceCard({
  checked,
  onToggle,
  label,
  detail,
  icon,
  disabled,
}: {
  checked: boolean
  onToggle: () => void
  label: React.ReactNode
  detail?: React.ReactNode
  icon?: React.ReactNode
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-4 py-2.5 text-left transition-colors active:scale-[0.99] disabled:opacity-70',
        checked ? 'border-foreground bg-secondary' : 'hover:bg-accent',
      )}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base">{label}</span>
        {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
      </span>
      <span
        aria-hidden
        className={cn(
          'grid size-6 shrink-0 place-items-center rounded-full border transition-colors',
          checked && 'border-foreground bg-foreground text-background',
        )}
      >
        {checked && <Check className="size-3.5" />}
      </span>
    </button>
  )
}

/** Réponse courte à cocher, parmi d'autres sur une même ligne. */
export function Chip({ checked, onToggle, children }: { checked: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      onClick={onToggle}
      className={cn(
        'inline-flex h-10 items-center gap-1.5 rounded-full border px-4 text-sm transition-colors active:scale-[0.98]',
        checked ? 'border-foreground bg-foreground text-background' : 'bg-card hover:bg-accent',
      )}
    >
      {checked ? <Check className="size-3.5" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
      {children}
    </button>
  )
}

/** Ligne d'une réponse chiffrée : son nom, son montant, de quoi la retirer. */
export function LineRow({
  children,
  onRemove,
  removeLabel,
}: {
  children: React.ReactNode
  onRemove?: () => void
  removeLabel?: string
}) {
  return (
    <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-2">
      {children}
      {onRemove && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label={removeLabel} onClick={onRemove}>
          <X />
        </Button>
      )}
    </div>
  )
}

/** « Un autre… » : un appui ouvre un champ, Entrée ou « Ajouter » ajoute ce qui est tapé. */
export function AddInline({
  label,
  placeholder,
  onAdd,
  children,
}: {
  label: string
  placeholder: string
  onAdd: (name: string) => void
  /** Champs en plus du nom (banque, type…). */
  children?: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const add = () => {
    const value = name.trim().replace(/\s+/g, ' ')
    if (!value) return
    onAdd(value)
    setName('')
    setOpen(false)
  }
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-dashed px-4 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Plus className="size-4" aria-hidden />
        {label}
      </button>
    )
  }
  return (
    <form
      className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed p-2"
      onSubmit={(e) => {
        e.preventDefault()
        add()
      }}
    >
      <input
        aria-label={label}
        placeholder={placeholder}
        value={name}
        autoFocus
        onChange={(e) => setName(e.target.value)}
        className={cn(inputClass, 'h-10 min-w-0 flex-1 basis-40 text-base')}
      />
      {children}
      <Button type="submit" variant="secondary" disabled={name.trim() === ''}>
        Ajouter
      </Button>
    </form>
  )
}
