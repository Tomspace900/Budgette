import { Select } from '@base-ui/react/select'
import { Check, ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { useBackToClose } from '@/lib/useBackToClose'
import { cn } from '@/lib/utils'

export interface PickerOption {
  value: string
  label: string
  /** Icône affichée devant le libellé, dans la liste comme dans le bouton. */
  icon?: React.ReactNode
  /** Titre du groupe ; les options d'un même groupe doivent se suivre. */
  group?: string
}

const SIZES = {
  /** Dans une ligne de liste. */
  sm: 'h-7 gap-1.5 rounded-md px-2 text-xs',
  /** Champ de formulaire, aligné sur `inputClass`. */
  md: 'h-8 gap-2 rounded-lg px-2.5 text-sm',
  /** Filtre arrondi, aligné sur les puces de filtre. */
  chip: 'h-8 gap-1.5 rounded-full px-3 text-xs',
}

/**
 * Liste de choix maison, à la place du `<select>` natif : mêmes icônes que le reste de l'app,
 * groupes titrés, et un rendu identique sur tous les appareils.
 */
export function Picker({
  value,
  onChange,
  options,
  label,
  size = 'md',
  className,
  muted,
}: {
  value: string
  onChange: (value: string) => void
  options: PickerOption[]
  /** Nom accessible du bouton. */
  label: string
  size?: keyof typeof SIZES
  className?: string
  /** Valeur « par défaut » : le bouton s'affiche en retrait. */
  muted?: boolean
}) {
  const [open, setOpen] = useState(false)
  useBackToClose(open, () => setOpen(false))
  const selected = options.find((o) => o.value === value)
  const groups: { title?: string; options: PickerOption[] }[] = []
  for (const option of options) {
    const last = groups.at(-1)
    if (last && last.title === option.group) last.options.push(option)
    else groups.push({ title: option.group, options: [option] })
  }

  return (
    <Select.Root
      value={value}
      onValueChange={(next) => next !== null && onChange(next)}
      items={options.map((o) => ({ value: o.value, label: o.label }))}
      open={open}
      onOpenChange={setOpen}
    >
      <Select.Trigger
        data-slot="picker"
        aria-label={label}
        className={cn(
          'flex min-w-0 cursor-pointer items-center border bg-transparent text-left transition-colors outline-none select-none hover:bg-accent focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 data-popup-open:bg-accent',
          SIZES[size],
          muted ? 'text-muted-foreground' : 'text-foreground',
          className,
        )}
      >
        {selected?.icon}
        <span className="min-w-0 flex-1 truncate">{selected?.label ?? '—'}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner className="z-50 outline-none select-none" sideOffset={4} alignItemWithTrigger={false}>
          <Select.Popup className="min-w-[max(var(--anchor-width),12rem)] origin-(--transform-origin) rounded-xl border bg-popover text-popover-foreground shadow-xl outline-none transition-[scale,opacity] duration-100 data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0">
            <Select.List className="max-h-[min(var(--available-height),22rem)] overflow-y-auto overscroll-contain p-1">
              {groups.map((group, i) => (
                <Select.Group key={group.title ?? `g${i}`} className={cn(i > 0 && 'mt-1 border-t pt-1')}>
                  {group.title && (
                    <Select.GroupLabel className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-muted-foreground">
                      {group.title}
                    </Select.GroupLabel>
                  )}
                  {group.options.map((option) => (
                    <Select.Item
                      key={option.value}
                      value={option.value}
                      className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm outline-none select-none data-highlighted:bg-accent md:min-h-8"
                    >
                      {option.icon}
                      <Select.ItemText className="min-w-0 flex-1 truncate">{option.label}</Select.ItemText>
                      <Select.ItemIndicator>
                        <Check className="size-3.5" aria-hidden />
                      </Select.ItemIndicator>
                    </Select.Item>
                  ))}
                </Select.Group>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
}
