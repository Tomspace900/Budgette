import { useUi } from '@/store/ui'

/** Durées de vibration en millisecondes ; un tableau alterne vibration et pause. */
const PATTERNS: Record<'tap' | 'select' | 'success' | 'error', number | number[]> = {
  /** Appui sur un bouton, un onglet, une ligne. */
  tap: 8,
  /** Choix validé dans une liste, bascule d'un réglage. */
  select: 14,
  success: [12, 70, 22],
  error: [36, 60, 36],
}

export type Haptic = keyof typeof PATTERNS

/** Vrai sur les appareils qui savent vibrer depuis une page web (Android ; pas l'iPhone). */
export const hapticsSupported = typeof navigator !== 'undefined' && 'vibrate' in navigator

/** Retour haptique, si l'appareil le permet et que l'utilisateur ne l'a pas coupé. */
export function haptic(kind: Haptic = 'tap'): void {
  if (!hapticsSupported || !useUi.getState().haptics) return
  navigator.vibrate(PATTERNS[kind])
}

const TAPPABLE = 'button, [role="tab"], [role="option"], summary, input[type="checkbox"], a[href]'

/**
 * Branche un retour discret sur tout ce qui se touche, sans avoir à y penser écran par écran.
 * Les moments qui comptent (import réussi, erreur) appellent `haptic` explicitement.
 */
export function installHaptics(): void {
  if (!hapticsSupported) return
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target instanceof Element ? event.target.closest(TAPPABLE) : null
      if (target && !target.matches(':disabled, [aria-disabled="true"]')) haptic('tap')
    },
    { capture: true },
  )
  document.addEventListener('change', (event) => {
    if (event.target instanceof HTMLSelectElement) haptic('select')
  })
}
