import { AlertDialog } from '@base-ui/react/alert-dialog'
import { Button } from '@/components/ui/button'
import { useBackToClose } from '@/lib/useBackToClose'
import { answerConfirm as close, useConfirm } from '@/store/confirm'

/** Boîte de confirmation unique, montée une fois dans l'application. */
export function ConfirmDialog() {
  const { request, open } = useConfirm()
  useBackToClose(open, () => close(false))
  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => !next && close(false)}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-(--overlay) transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-popover p-5 shadow-2xl transition duration-150 data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0">
          <AlertDialog.Title className="text-base font-medium">{request?.title}</AlertDialog.Title>
          {request?.description && (
            <AlertDialog.Description className="mt-1.5 text-sm text-muted-foreground">
              {request.description}
            </AlertDialog.Description>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => close(false)}>
              Annuler
            </Button>
            <Button variant="destructive" onClick={() => close(true)}>
              {request?.confirmLabel}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
