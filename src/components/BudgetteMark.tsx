import type { SVGProps } from 'react'
import { cn } from '@/lib/utils'

/** Courbe du logo, dans un carré pour se ranger comme une icône. */
const CURVE = '120,344 210,254 280,314 392,176'

/**
 * Signe de Budgette, l'assistante : la courbe du logo, à la couleur du texte (violette avec
 * `text-ai`). Remplace l'étincelle partout où l'IA intervient. `animated` la fait se tracer,
 * comme le loader.
 */
export function BudgetteMark({ animated, className, ...props }: SVGProps<SVGSVGElement> & { animated?: boolean }) {
  return (
    <svg
      viewBox="96 96 324 324"
      fill="none"
      stroke="currentColor"
      strokeWidth="40"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('size-4 shrink-0 overflow-visible', className)}
      role={props['aria-label'] ? 'img' : undefined}
      aria-hidden={props['aria-label'] ? undefined : true}
      {...props}
    >
      {animated && <polyline points={CURVE} strokeOpacity={0.2} />}
      <polyline points={CURVE} pathLength={1} className={cn(animated && 'ai-curve')} />
      <circle cx="392" cy="176" r="30" fill="currentColor" stroke="none" className={cn(animated && 'ai-curve-dot')} />
    </svg>
  )
}
