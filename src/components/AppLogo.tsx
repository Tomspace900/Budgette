import { cn } from '@/lib/utils'
import { LOGO_CURVE } from './Loader'

/** Logo de Budgette : la courbe seule, à la couleur du texte (noire en clair, blanche en sombre). */
export function AppLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="96 148 320 220"
      className={cn('h-5 w-auto shrink-0 text-foreground', className)}
      role="img"
      aria-label="Budgette"
      fill="none"
      stroke="currentColor"
      strokeWidth="40"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points={LOGO_CURVE} />
    </svg>
  )
}
