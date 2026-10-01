import { cn } from '@/lib/utils'

/** Tracé du logo de Budgette, recadré sur la courbe. */
const CURVE = '120,344 210,254 280,314 392,176'

/**
 * Attente d'une réponse de Gemini, la même partout (discussion, classement, test) : la courbe du
 * logo qui se trace en violet, et au besoin ce que Budgette est en train de faire.
 */
export function AiLoader({ label, className }: { label?: string; className?: string }) {
  return (
    <span role="status" aria-label={label ?? 'Budgette réfléchit'} className={cn('inline-flex items-center gap-2', className)}>
      <svg viewBox="96 148 324 220" className="h-5 w-auto shrink-0 overflow-visible" aria-hidden>
        <polyline points={CURVE} fill="none" className="stroke-ai/20" strokeWidth="40" strokeLinecap="round" strokeLinejoin="round" />
        <polyline
          points={CURVE}
          pathLength={1}
          fill="none"
          className="ai-curve stroke-ai"
          strokeWidth="40"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="392" cy="176" r="30" className="ai-curve-dot fill-ai" />
      </svg>
      {label && <span className="text-xs text-muted-foreground">{label}</span>}
    </span>
  )
}
