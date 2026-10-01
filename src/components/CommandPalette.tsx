import { Dialog } from '@base-ui/react/dialog'
import { type LucideIcon, MessageCircle, Sparkles } from 'lucide-react'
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
  /** Entrée propre au copilote : teintée de la couleur réservée à l'IA. */
  ai?: boolean
  run: () => void
}

/** Conversation affichée dans la palette ; `question` vaut null quand on reprend sans question. */
export interface ChatSlot {
  /** Copilote configuré et joignable. */
  available: boolean
  /** Une conversation existe déjà : la palette propose de la reprendre. */
  hasConversation: boolean
  render: (question: { id: number; text: string } | null, back: () => void) => React.ReactNode
}

const normalize = (text: string) =>
  text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')

/**
 * Barre unique ouverte par ⌘K ou la loupe : commandes, opérations, et copilote. Un texte qui ne
 * correspond à rien est une question : `Entrée` l'envoie au copilote.
 */
export function CommandPalette({
  open,
  onOpenChange,
  commands,
  search,
  chat,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  commands: Command[]
  /** Résultats propres au texte saisi (opérations trouvées…), ajoutés après les commandes. */
  search?: (query: string) => Command[]
  chat?: ChatSlot
}) {
  const [query, setQuery] = useState('')
  const [chatting, setChatting] = useState(false)
  const [question, setQuestion] = useState<{ id: number; text: string } | null>(null)
  useBackToClose(open, () => onOpenChange(false))
  const [active, setActive] = useState(0)

  const ask = (text: string | null) => {
    // L'identifiant distingue deux envois du même texte.
    if (text) setQuestion({ id: Date.now(), text })
    setChatting(true)
  }

  const results = useMemo(() => {
    const words = normalize(query).split(/\s+/).filter(Boolean)
    const matching = commands.filter((c) => {
      const text = normalize(`${c.label} ${c.keywords ?? ''}`)
      return words.every((w) => text.includes(w))
    })
    const found = words.length > 0 && search ? [...matching, ...search(query)] : matching
    if (!chat?.available) return found
    const text = query.trim()
    // Sans résultat, la question passe en tête et `Entrée` l'envoie ; sinon elle reste en fin de liste.
    const askEntry: Command[] = text
      ? [{ id: 'ask', label: `Demander au copilote : « ${text} »`, icon: Sparkles, ai: true, run: () => ask(text) }]
      : chat.hasConversation
        ? [{ id: 'resume', label: 'Reprendre la conversation avec le copilote', icon: MessageCircle, ai: true, run: () => ask(null) }]
        : [{ id: 'open-chat', label: 'Poser une question au copilote', icon: Sparkles, ai: true, run: () => ask(null) }]
    return [...found, ...askEntry]
  }, [commands, query, search, chat?.available, chat?.hasConversation])
  const index = Math.min(active, results.length - 1)

  const run = (command: Command | undefined) => {
    if (!command) return
    // Le copilote s'ouvre dans la palette ; tout le reste la ferme.
    if (!command.ai) onOpenChange(false)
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
          setChatting(false)
        }
      }}
    >
      {/* Gardée en place une fois fermée : une réponse en cours continue d'arriver. */}
      <Dialog.Portal keepMounted>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-(--overlay) transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup
          aria-label={chatting ? 'Copilote' : 'Rechercher ou demander'}
          data-chat={chatting || undefined}
          className={cn(
            'fixed z-50 flex flex-col overflow-hidden border bg-popover shadow-2xl outline-none transition duration-150 data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0',
            chatting
              ? 'inset-0 border-0 pt-(--safe-top) md:inset-auto md:border md:top-[8vh] md:left-1/2 md:h-[80vh] md:w-[min(40rem,calc(100vw-2rem))] md:-translate-x-1/2 md:rounded-xl md:pt-0'
              : 'top-[12vh] left-1/2 max-h-[70vh] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 rounded-xl',
          )}
        >
          {chat && (
            <div className={cn('min-h-0 flex-1 flex-col', chatting ? 'flex' : 'hidden')}>
              {chat.render(question, () => {
                setChatting(false)
                setQuery('')
                setActive(0)
              })}
            </div>
          )}
          {!chatting && (
            <>
              <input
                autoFocus
                role="combobox"
                aria-expanded
                aria-controls="command-list"
                aria-activedescendant={results[index] ? `command-${results[index].id}` : undefined}
                aria-label="Rechercher une commande ou une opération, ou poser une question"
                placeholder={chat?.available ? 'Rechercher ou demander…' : 'Commande, ou opération à retrouver…'}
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
                    <command.icon className={cn('size-4 shrink-0', command.ai && 'text-ai')} aria-hidden />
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
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
