import { Amount } from '@/components/Amount'
import { TransactionRow } from '@/components/TransactionRow'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import type { Transaction } from '@/domain/types'
import { useBackToClose } from '@/lib/useBackToClose'
import { useIsDesktop } from '@/lib/useMediaQuery'

export interface Drill {
  title: string
  transactions: Transaction[]
}

/** Volet latéral listant les opérations derrière une ligne du budget. */
export function DrillSheet({
  drill,
  open,
  onClose,
}: {
  /** Conservé après fermeture pour que le contenu reste affiché pendant l'animation. */
  drill: Drill | null
  open: boolean
  onClose: () => void
}) {
  const list = [...(drill?.transactions ?? [])].sort(
    (a, b) => b.date.localeCompare(a.date) || a.amount - b.amount,
  )
  const total = list.reduce((s, t) => s + t.amount, 0)
  useBackToClose(open, onClose)
  const isDesktop = useIsDesktop()
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side={isDesktop ? 'right' : 'bottom'}
        className="gap-0 data-[side=bottom]:max-h-[85dvh] data-[side=bottom]:rounded-t-2xl data-[side=bottom]:pb-[env(safe-area-inset-bottom)] data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        <SheetHeader className="border-b pr-12">
          <SheetTitle>{drill?.title}</SheetTitle>
          <SheetDescription>
            <span className="num">{list.length}</span> opération{list.length > 1 ? 's' : ''} ·{' '}
            <Amount cents={total} sign className="text-foreground" />
          </SheetDescription>
        </SheetHeader>
        {list.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">Aucune opération ce mois-ci.</p>
        ) : (
          <ul className="flex-1 divide-y overflow-y-auto">
            {list.map((t) => (
              <TransactionRow key={t.id} t={t} showDate />
            ))}
          </ul>
        )}
      </SheetContent>
    </Sheet>
  )
}
