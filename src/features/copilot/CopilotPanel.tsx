import { Drawer } from '@base-ui/react/drawer'
import { useBackToClose } from '@/lib/useBackToClose'
import { useIsDesktop } from '@/lib/useMediaQuery'
import { cn } from '@/lib/utils'
import { closeCopilot, useCopilot } from '@/store/copilot'
import { Chat } from './Chat'

/**
 * Volet du copilote. Sur ordinateur, une colonne à droite qui laisse l'application utilisable à
 * côté ; sur téléphone, une feuille plein écran qu'on ferme en la tirant vers le bas, comme les
 * autres volets. Fermé, il reste monté : une réponse en cours continue d'arriver.
 */
export function CopilotPanel({ month }: { month: string }) {
  const isDesktop = useIsDesktop()
  const open = useCopilot((s) => s.open)
  const question = useCopilot((s) => s.question)
  useBackToClose(open, closeCopilot)
  const chat = <Chat month={month} question={question} focus={open && isDesktop} onClose={closeCopilot} />

  if (isDesktop) {
    return (
      <aside
        aria-label="Budgette, ton assistante"
        hidden={!open}
        onKeyDown={(e) => {
          if (e.key === 'Escape') closeCopilot()
        }}
        className="sticky top-0 flex h-dvh w-[26rem] shrink-0 flex-col border-l bg-popover"
      >
        {chat}
      </aside>
    )
  }

  return (
    <Drawer.Root open={open} onOpenChange={(next) => !next && closeCopilot()}>
      <Drawer.Portal keepMounted>
        <Drawer.Backdrop className="fixed inset-0 z-50 min-h-dvh bg-(--overlay) opacity-[calc(1-var(--drawer-swipe-progress))] transition-opacity duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:opacity-0 data-starting-style:opacity-0 data-swiping:duration-0" />
        <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
          <Drawer.Popup
            aria-label="Budgette, ton assistante"
            className={cn(
              'flex h-[calc(100dvh-var(--safe-top)-0.5rem)] w-full flex-col overflow-hidden rounded-t-2xl border-t bg-popover text-popover-foreground shadow-2xl outline-none',
              '[transform:translateY(var(--drawer-swipe-movement-y))] transition-transform duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:[transform:translateY(100%)] data-starting-style:[transform:translateY(100%)] data-swiping:select-none data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)]',
            )}
          >
            <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/40" aria-hidden />
            <Drawer.Title className="sr-only">Budgette, ton assistante</Drawer.Title>
            {chat}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
