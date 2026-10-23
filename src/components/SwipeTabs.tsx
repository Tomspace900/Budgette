import { type ReactNode, useLayoutEffect, useRef } from 'react'
import { haptic } from '@/lib/haptics'
import { animateEnter, type Step, useSwipeTabs } from '@/lib/swipeTabs'
import { useIsDesktop } from '@/lib/useMediaQuery'
import { cn } from '@/lib/utils'

interface SwipeTabsProps<T extends string> {
  /** Nom de la rangée d'onglets, pour les lecteurs d'écran. */
  label: string
  tabs: readonly { id: T; label: ReactNode }[]
  value: T
  onChange: (id: T) => void
  /**
   * Rangée qui défile quand les onglets sont nombreux (les mois) ; l'onglet actif y est gardé
   * en vue. Sinon les onglets se partagent la largeur.
   */
  scrollable?: boolean
  /** Bouton à droite de la rangée, hors du défilement : toujours en vue. */
  end?: ReactNode
  /** Espacement entre la rangée et le contenu. */
  className?: string
  /** Le contenu de l'onglet actif : c'est lui qui glisse, la rangée d'onglets reste en place. */
  children: ReactNode
}

/**
 * Onglets dans un écran (Réglages, mois de l'Aperçu, budgets). Une pastille glisse d'un onglet à l'autre ;
 * sur téléphone, un balayage sur le contenu change d'onglet, la pastille suivant le doigt. Au
 * premier ou au dernier onglet, le geste revient aux onglets de l'application.
 */
export function SwipeTabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  scrollable = false,
  end,
  className = 'space-y-4',
  children,
}: SwipeTabsProps<T>) {
  const index = tabs.findIndex((t) => t.id === value)
  const list = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLSpanElement>(null)

  // `progress` (comme `--swipe`) place la pastille entre l'onglet actif et son voisin pendant
  // un balayage ; les onglets peuvent être de largeurs inégales.
  const placePill = (progress = 0) => {
    const buttons = list.current?.querySelectorAll<HTMLElement>('[role="tab"]')
    const active = buttons?.[index]
    if (!active || !pill.current) return
    const neighbor = buttons?.[index + (progress > 0 ? -1 : 1)] ?? active
    const t = Math.min(Math.abs(progress), 1)
    const lerp = (a: number, b: number) => a + (b - a) * t
    pill.current.style.width = `${lerp(active.offsetWidth, neighbor.offsetWidth)}px`
    pill.current.style.transform = `translateX(${lerp(active.offsetLeft, neighbor.offsetLeft)}px)`
  }
  // Rangée qui défile : l'onglet actif est ramené au centre.
  const centerActive = (behavior: ScrollBehavior) => {
    const strip = list.current
    const active = strip?.querySelectorAll<HTMLElement>('[role="tab"]')[index]
    if (!scrollable || !strip || !active) return
    strip.scrollTo({ left: active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2, behavior })
  }
  const placeRef = useRef(placePill)
  const centerRef = useRef(centerActive)
  useLayoutEffect(() => {
    placeRef.current = placePill
    centerRef.current = centerActive
  })
  // Changement d'onglet : défilement animé, sauf à l'ouverture.
  const scrolled = useRef(false)
  useLayoutEffect(() => {
    placeRef.current()
    centerRef.current(scrolled.current ? 'smooth' : 'instant')
    scrolled.current = true
  }, [index, scrollable])

  // À l'ouverture, les onglets peuvent encore changer de largeur après ce premier placement
  // (police chargée entre-temps, y compris avant le premier rappel ci-dessous), comme plus tard
  // si la fenêtre change : chaque rappel recale pastille et défilement, sans animation.
  // L'observateur n'est pas recréé à chaque changement d'onglet, ce qui couperait le défilement animé.
  useLayoutEffect(() => {
    const strip = list.current
    if (!strip) return
    const observer = new ResizeObserver(() => {
      placeRef.current()
      centerRef.current('instant')
    })
    observer.observe(strip)
    strip.querySelectorAll('[role="tab"]').forEach((tab) => observer.observe(tab))
    return () => observer.disconnect()
  }, [tabs.length])

  const isDesktop = useIsDesktop()
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useSwipeTabs({
    area: root,
    content: panel,
    root,
    nested: true,
    enabled: !isDesktop && tabs.length > 1,
    canGo: (step) => index >= 0 && tabs[index + step] !== undefined,
    go: (step) => {
      haptic('tap')
      onChange(tabs[index + step].id)
    },
    onProgress: (progress) => placeRef.current(progress),
  })

  // Le contenu qui arrive glisse depuis le côté de son onglet, au doigt comme au clic.
  const shown = useRef(index)
  useLayoutEffect(() => {
    const from = shown.current
    shown.current = index
    if (from === index || from < 0 || index < 0 || !panel.current) return
    animateEnter(panel.current, Math.sign(index - from) as Step)
  }, [index])

  return (
    <div ref={root} className={className}>
      <div className="flex items-center gap-2">
        <div
          ref={list}
          role="tablist"
          aria-label={label}
          className={cn(
            'relative flex min-w-0 flex-1 gap-1 rounded-xl border bg-card p-1',
            scrollable && 'overflow-x-auto [scrollbar-width:none]',
          )}
        >
          <span
            ref={pill}
            aria-hidden
            className="swipe-pill pointer-events-none absolute top-1 left-0 h-8 rounded-lg bg-secondary transition-[transform,width] duration-300 ease-[cubic-bezier(0.32,1.2,0.52,1)] motion-reduce:transition-none"
          />
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={t.id === value}
              onClick={() => onChange(t.id)}
              className={cn(
                'relative h-8 rounded-lg px-2 text-[13px] whitespace-nowrap transition-colors duration-300 active:scale-[0.98] sm:text-sm',
                scrollable ? 'flex-none px-3' : 'flex-auto sm:flex-1',
                t.id === value ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        {end}
      </div>
      <div ref={panel}>{children}</div>
    </div>
  )
}
