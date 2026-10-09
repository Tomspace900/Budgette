import { Check, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Suggestion à cocher : un appui l'ajoute ou la retire. `single` : un choix parmi d'autres, sans
 * signe d'ajout.
 */
export function Chip({
  checked,
  onToggle,
  single,
  children,
}: {
  checked: boolean
  onToggle: () => void
  single?: boolean
  children: React.ReactNode
}) {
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
      {checked ? <Check className="size-3.5" aria-hidden /> : !single && <Plus className="size-3.5" aria-hidden />}
      {children}
    </button>
  )
}
