import { cn } from '@/lib/utils'

/** Logo de Budgette : la courbe claire sur une tuile noire, comme l'icône de l'application. */
export function AppLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" className={cn('size-7 shrink-0', className)} role="img" aria-label="Budgette">
      <rect width="512" height="512" rx="112" fill="#000000" />
      <polyline
        points="120,340 210,250 280,310 392,172"
        fill="none"
        stroke="#f4f4f5"
        strokeWidth="40"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
