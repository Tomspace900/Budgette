import { Popover } from '@base-ui/react/popover'
import { Info } from 'lucide-react'

/**
 * Explication d'un terme de l'app (marge, exceptionnelle…). Ouverte au toucher comme au clic :
 * une infobulle au survol ne marcherait pas sur téléphone.
 */
export function Hint({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={`Qu'est-ce que ${label} ?`}
        // Zone d'appui de 32 px autour d'une icône de 14 px.
        className="-m-2 inline-grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40 data-popup-open:text-foreground"
      >
        <Info className="size-3.5" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} className="z-50">
          <Popover.Popup className="max-w-[min(18rem,calc(100vw-2rem))] origin-(--transform-origin) rounded-xl border bg-popover px-3.5 py-3 text-xs leading-relaxed text-popover-foreground shadow-xl outline-none transition-[scale,opacity] duration-100 data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0">
            <Popover.Title className="mb-1 text-sm font-medium">{label}</Popover.Title>
            <Popover.Description render={<div />} className="text-muted-foreground">
              {children}
            </Popover.Description>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
