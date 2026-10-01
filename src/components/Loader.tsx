import { cn } from '@/lib/utils'

/** Courbe du logo de Budgette. */
export const LOGO_CURVE = '120,340 210,250 280,310 392,172'

/**
 * Chargement, partout dans l'app à la place des spinners : la courbe du logo qui se trace, à la
 * couleur du texte autour (celle du bouton qui attend, par exemple).
 */
export function Loader({ label = 'Chargement', className }: { label?: string; className?: string }) {
  return (
    <svg
      viewBox="96 148 320 220"
      role="status"
      aria-label={label}
      className={cn('h-4 w-auto shrink-0 overflow-visible', className)}
      fill="none"
      stroke="currentColor"
      strokeWidth="40"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points={LOGO_CURVE} strokeOpacity={0.2} />
      <polyline points={LOGO_CURVE} pathLength={1} className="loader-curve" />
    </svg>
  )
}
