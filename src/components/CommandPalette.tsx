import { Dialog } from '@base-ui/react/dialog'
import type { LucideIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useBackToClose } from '@/lib/useBackToClose'
import { cn } from '@/lib/utils'

export interface Command {
  id: string
  label: string
  /** Mots supplémentaires reconnus par la recherche. */
  keywords?: string
  /** Précision affichée à droite (date, montant…). */
  detail?: string
  /** Raccourci affiché à droite. */
  shortcut?: string
  icon: LucideIcon
  run: () => void
}

const normalize = (text: string) =>
  text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')

/** Palette de commandes ouverte par ⌘K : recherche, flèches, Entrée. */
export function CommandPalette({
  open,
  onOpenChange,
  commands,
  search,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  commands: Command[]
  /** Résultats propres au texte saisi (opérations trouvées…), ajoutés après les commandes. */
  search?: (query: string) => Command[]
}) {
  const [query, setQuery] = useState('')
  useBackToClose(open, () => onOpenChange(false))
  const [active, setActive] = useState(0)

  const results = useMemo(() => {
    const words = normalize(query).split(/\s+/).filter(Boolean)
    const matching = commands.filter((c) => {
      const text = normalize(`${c.label} ${c.keywords ?? ''}`)
      return words.every((w) => text.includes(w))
    })
    return words.length > 0 && search ? [...matching, ...search(query)] : matching
  }, [commands, query, search])
  const index = Math.min(active, results.length - 1)

  const run = (command: Command | undefined) => {
    if (!command) return
    onOpenChange(false)
    command.run()
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (next) {
          setQuery('')
          setActive(0)
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-(--overlay) transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup
          aria-label="Palette de commandes"
          className="fixed top-[12vh] left-1/2 z-50 flex max-h-[70vh] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border bg-popover shadow-2xl transition duration-150 data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0"
        >
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="command-list"
            aria-activedescendant={results[index] ? `command-${results[index].id}` : undefined}
            aria-label="Rechercher une commande ou une opération"
            placeholder="Commande, ou opération à retrouver…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((index + 1) % Math.max(results.length, 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((index - 1 + results.length) % Math.max(results.length, 1))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                run(results[index])
              }
            }}
            className="h-12 shrink-0 border-b bg-transparent px-4 text-sm outline-none placeholder:text-muted-foreground/60"
          />
          <ul id="command-list" role="listbox" className="overflow-y-auto p-1.5">
            {results.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-muted-foreground">Aucun résultat</li>
            )}
            {results.map((command, i) => (
              <li
                key={command.id}
                id={`command-${command.id}`}
                role="option"
                aria-selected={i === index}
                onPointerMove={() => setActive(i)}
                onClick={() => run(command)}
                ref={(el) => {
                  if (i === index) el?.scrollIntoView({ block: 'nearest' })
                }}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm',
                  i === index ? 'bg-accent text-foreground' : 'text-muted-foreground',
                )}
              >
                <command.icon className="size-4 shrink-0" aria-hidden />
                <span className="flex-1 truncate">{command.label}</span>
                {command.detail && (
                  <span className="num shrink-0 text-xs text-muted-foreground">{command.detail}</span>
                )}
                {command.shortcut && (
                  <kbd className="num rounded border px-1.5 text-[10px] text-muted-foreground">
                    {command.shortcut}
                  </kbd>
                )}
              </li>
            ))}
          </ul>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
