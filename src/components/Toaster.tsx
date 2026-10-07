import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { UpdatePrompt } from '@/components/UpdatePrompt'
import { useToasts } from '@/store/toast'

/** Pile des toasts, au-dessus de la barre de navigation sur téléphone ; la mise à jour en tête. */
export function Toaster() {
  const toasts = useToasts((s) => s.toasts)
  const dismiss = useToasts((s) => s.dismiss)
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 flex flex-col items-center gap-2 px-4 md:right-6 md:bottom-6 md:left-auto md:items-end md:px-0"
    >
      <UpdatePrompt />
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === 'error' ? 'alert' : 'status'}
          className={cn(
            'pointer-events-auto flex w-full max-w-sm animate-in items-center gap-3 rounded-xl border bg-popover py-2 pr-2 pl-4 text-sm shadow-lg fade-in slide-in-from-bottom-2',
            t.tone === 'error' && 'border-loss/40',
          )}
        >
          <p className={cn('min-w-0 flex-1', t.tone === 'error' && 'text-loss')}>{t.message}</p>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                t.action!.run()
                dismiss(t.id)
              }}
              className="h-8 shrink-0 rounded-lg px-2.5 text-sm font-medium transition-colors hover:bg-accent"
            >
              {t.action.label}
            </button>
          )}
          <button
            type="button"
            aria-label="Fermer"
            onClick={() => dismiss(t.id)}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      ))}
    </div>
  )
}
