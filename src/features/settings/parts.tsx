import { ChevronRight, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Bloc titré des réglages : un titre, une aide, puis une carte. */
export function Section({
  title,
  hint,
  action,
  children,
}: {
  title: string
  hint?: string
  /** Contrôle aligné à droite du titre. */
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="text-sm font-medium">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      <div className="mt-2 divide-y rounded-xl border bg-card">{children}</div>
    </section>
  )
}

/** Ligne de liste en lecture seule ; un appui ouvre son volet d'édition. */
export function ListRow({
  icon,
  label,
  detail,
  trailing,
  onClick,
}: {
  icon?: React.ReactNode
  label: React.ReactNode
  detail?: React.ReactNode
  /** Contenu à droite, avant le chevron (un montant…). */
  trailing?: React.ReactNode
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors hover:bg-accent active:bg-accent"
    >
      {icon && <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
      </span>
      {trailing}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  )
}

/** Dernière ligne d'une liste : en ajouter une. */
export function AddRow({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex min-h-12 w-full items-center gap-3 px-3 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-full border border-dashed">
        <Plus className="size-4" aria-hidden />
      </span>
      {label}
    </button>
  )
}

/** Champ titré d'un volet d'édition. */
export function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <p className="text-xs text-muted-foreground">{label}</p>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}
