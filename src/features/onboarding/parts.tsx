import { X } from 'lucide-react'
import { inputClass } from '@/components/MoneyInput'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Ligne éditable d'une liste du démarrage : ses champs, puis de quoi la retirer. */
export function Row({ children, onRemove, removeLabel }: { children: React.ReactNode; onRemove?: () => void; removeLabel?: string }) {
  return (
    <div className="flex min-h-12 flex-wrap items-center gap-2 px-3 py-2">
      {children}
      {onRemove && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label={removeLabel} onClick={onRemove}>
          <X />
        </Button>
      )}
    </div>
  )
}

export function TextInput({
  value,
  onChange,
  label,
  placeholder,
  className,
  disabled,
  autoFocus,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  placeholder?: string
  className?: string
  disabled?: boolean
  autoFocus?: boolean
}) {
  return (
    <input
      aria-label={label}
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      autoFocus={autoFocus}
      onChange={(e) => onChange(e.target.value)}
      className={cn(inputClass, 'h-9 min-w-0 flex-1 basis-40 disabled:opacity-60', className)}
    />
  )
}
