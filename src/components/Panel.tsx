import { Drawer } from '@base-ui/react/drawer'
import { XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useBackToClose } from '@/lib/useBackToClose'
import { useIsDesktop } from '@/lib/useMediaQuery'

interface PanelProps {
  open: boolean
  onClose: () => void
  title: React.ReactNode
  description?: React.ReactNode
  /** Contenu ajouté sous le titre, dans l'en-tête fixe (un montant…). */
  header?: React.ReactNode
  /** Barre d'actions collée en bas (Enregistrer, Supprimer…). */
  footer?: React.ReactNode
  /** Champ à focaliser à l'ouverture, même au doigt : le clavier s'ouvre aussitôt. */
  initialFocus?: React.RefObject<HTMLElement | null>
  children: React.ReactNode
}

/**
 * Volet de détail ou d'édition. Sur téléphone, une feuille basse qu'on ferme en la tirant vers le
 * bas ; sur ordinateur, un volet à droite. Le geste retour le ferme dans les deux cas.
 */
export function Panel(props: PanelProps) {
  const isDesktop = useIsDesktop()
  useBackToClose(props.open, props.onClose)
  return isDesktop ? <SidePanel {...props} /> : <BottomPanel {...props} />
}

function SidePanel({ open, onClose, title, description, header, footer, initialFocus, children }: PanelProps) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        initialFocus={initialFocus}
        className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        <SheetHeader className="border-b pr-12">
          <SheetTitle className="truncate">{title}</SheetTitle>
          {description && <SheetDescription render={<div />}>{description}</SheetDescription>}
          {header}
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer && <div className="flex gap-2 border-t p-4">{footer}</div>}
      </SheetContent>
    </Sheet>
  )
}

function BottomPanel({ open, onClose, title, description, header, footer, initialFocus, children }: PanelProps) {
  return (
    <Drawer.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-50 min-h-dvh bg-(--overlay) opacity-[calc(1-var(--drawer-swipe-progress))] transition-opacity duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:opacity-0 data-starting-style:opacity-0 data-swiping:duration-0" />
        <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
          {/* Le bas déborde de 3rem sous l'écran : tiré vers le haut, le volet ne laisse pas de vide.
              Au moins 1,25rem reste visible sous le contenu, à l'écart des coins arrondis de l'écran. */}
          <Drawer.Popup
            initialFocus={initialFocus}
            className="-mb-12 flex max-h-[calc(88dvh+3rem)] w-full flex-col rounded-t-2xl border-t bg-popover pb-[calc(max(env(safe-area-inset-bottom,0px),1.25rem)+3rem)] text-sm text-popover-foreground shadow-2xl outline-none [transform:translateY(var(--drawer-swipe-movement-y))] transition-transform duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:[transform:translateY(calc(100%-3rem+2px))] data-starting-style:[transform:translateY(calc(100%-3rem+2px))] data-swiping:select-none data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)]">
            <div className="mx-auto mt-2 mb-1 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/40" aria-hidden />
            <div className="relative shrink-0 border-b px-4 pt-2 pb-4 pr-12">
              <Drawer.Title className="truncate text-base font-medium">{title}</Drawer.Title>
              {description && (
                <Drawer.Description render={<div />} className="text-sm text-muted-foreground">
                  {description}
                </Drawer.Description>
              )}
              {header}
              <Drawer.Close
                render={<Button variant="ghost" size="icon" className="absolute top-1 right-2" />}
                aria-label="Fermer"
              >
                <XIcon />
              </Drawer.Close>
            </div>
            <Drawer.Content className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</Drawer.Content>
            {footer && <div className="flex shrink-0 gap-2 border-t px-4 pt-3">{footer}</div>}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
