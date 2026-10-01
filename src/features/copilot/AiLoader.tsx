import { cn } from '@/lib/utils'

/**
 * Attente d'une réponse de Gemini, la même partout (discussion, classement, test) : trois points
 * violets qui rebondissent de gauche à droite, et au besoin ce que Budgette est en train de faire.
 */
export function AiLoader({ label, className }: { label?: string; className?: string }) {
  return (
    <span role="status" aria-label={label ?? 'Budgette réfléchit'} className={cn('inline-flex items-center gap-2', className)}>
      <span className="flex h-4 items-center gap-1" aria-hidden>
        {[0, 140, 280].map((delay) => (
          <span key={delay} className="ai-dot size-1.5 rounded-full bg-ai" style={{ animationDelay: `${delay}ms` }} />
        ))}
      </span>
      {label && <span className="text-xs text-muted-foreground">{label}</span>}
    </span>
  )
}
