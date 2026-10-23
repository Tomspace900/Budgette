import { type RefObject, useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'

/**
 * Balayage horizontal entre les onglets, au doigt seulement. Le contenu suit le doigt, puis
 * part du côté du geste ; au premier ou au dernier onglet, il résiste comme un élastique.
 * Pendant le geste, `--swipe` (de -1 à 1, positif vers la droite) est posé sur `root` pour que
 * la barre d'onglets suive aussi, et `data-swiping` y coupe ses transitions.
 *
 * Des onglets imbriqués (ceux des Réglages, et les budgets dans les Réglages) gardent le geste quand ils ont un voisin dans ce
 * sens ; à leur premier ou dernier onglet, ils le laissent aux onglets principaux.
 */

/** Gestes déjà pris par des onglets imbriqués : les onglets principaux les ignorent. */
const claimed = new WeakSet<Event>()

/** Sens du changement d'onglet : -1 vers celui de gauche, 1 vers celui de droite. */
export type Step = -1 | 1

/** Déplacement freiné au-delà du premier ou du dernier onglet. */
export function rubberBand(dx: number, width: number): number {
  const pull = (1 - 1 / ((Math.abs(dx) * 0.55) / width + 1)) * width
  return Math.sign(dx) * pull
}

/**
 * Onglet visé au lâcher : assez loin (un tiers de l'écran), ou lancé assez vite dans le sens
 * du geste. `velocity` en pixels par milliseconde.
 */
export function swipeStep(dx: number, velocity: number, width: number): Step | 0 {
  const flick = Math.abs(velocity) > 0.45 && Math.sign(velocity) === Math.sign(dx) && Math.abs(dx) > 24
  const far = Math.abs(dx) > width / 3 && !(Math.sign(velocity) === -Math.sign(dx) && Math.abs(velocity) > 0.3)
  if (!flick && !far) return 0
  // Le doigt va vers la droite : on révèle l'onglet de gauche.
  return dx > 0 ? -1 : 1
}

/** Ce qui défile déjà à l'horizontale ou suit le doigt (graphiques) garde le geste pour lui. */
function ownsGesture(target: EventTarget | null, area: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== area; el = el.parentElement) {
    // Un champ non sélectionné laisse passer le balayage : sinon un écran rempli de montants
    // (le Budget) ne se balaierait presque nulle part. Un curseur, lui, glisse toujours.
    if (el.matches('input[type="range"], textarea, select, [data-no-swipe]')) return true
    if (el.matches('input') && el === document.activeElement) return true
    const style = getComputedStyle(el)
    if (style.touchAction === 'none' || style.touchAction.startsWith('pan-x')) return true
    if (/auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth) return true
  }
  return false
}

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Entrée d'un écran : il glisse depuis le côté d'où l'on vient. Sur ordinateur, où les onglets
 * sont empilés à gauche, un simple fondu avec une légère montée.
 */
export function animateEnter(el: HTMLElement, step: Step | 0): void {
  const desktop = window.matchMedia('(min-width: 768px)').matches
  const offset = Math.min(el.clientWidth * 0.18, 72)
  const from =
    reducedMotion() ? 'none' : desktop || step === 0 ? 'translateY(8px)' : `translateX(${step * offset}px)`
  el.animate([{ transform: from, opacity: 0 }, { transform: 'none', opacity: 1 }], {
    duration: reducedMotion() ? 150 : 340,
    easing: EASE_OUT,
  })
}

interface Options {
  /** Où le geste peut commencer. */
  area: RefObject<HTMLElement | null>
  /** Ce qui suit le doigt. */
  content: RefObject<HTMLElement | null>
  /** Reçoit `--swipe` et `data-swiping`. */
  root: RefObject<HTMLElement | null>
  enabled: boolean
  /** Existe-t-il un onglet dans ce sens ? */
  canGo: (step: Step) => boolean
  /** Change d'onglet ; appelé de façon synchrone pour enchaîner sans saut. */
  go: (step: Step) => void
  /** Onglets imbriqués dans d'autres : voir plus haut. */
  nested?: boolean
  /** Avancement du geste, comme `--swipe`, pour une pastille placée en JavaScript. */
  onProgress?: (progress: number) => void
}

export function useSwipeTabs(options: Options): void {
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
  })

  useEffect(() => {
    const area = options.area.current
    if (!area || !options.enabled) return

    let gesture: {
      id: number
      x: number
      y: number
      /** null tant que le sens (horizontal ou non) n'est pas tranché. */
      horizontal: boolean | null
      dx: number
      samples: { x: number; t: number }[]
    } | null = null
    let running: Animation | null = null

    const content = () => latest.current.content.current
    const root = () => latest.current.root.current
    const setProgress = (progress: number) => {
      root()?.style.setProperty('--swipe', String(progress))
      latest.current.onProgress?.(progress)
    }
    const release = () => {
      const r = root()
      if (r) {
        delete r.dataset.swiping
        r.style.removeProperty('--swipe')
      }
      latest.current.onProgress?.(0)
    }
    const place = (el: HTMLElement, dx: number, width: number) => {
      el.style.transform = `translateX(${dx}px)`
      el.style.opacity = String(1 - Math.min(Math.abs(dx) / width, 1) * 0.6)
    }
    const clear = (el: HTMLElement) => {
      el.style.transform = ''
      el.style.opacity = ''
    }

    // Un geste qui a fait glisser l'écran ne doit pas, au lâcher, valoir un appui sur une ligne.
    const swallowClick = () => {
      const stop = (e: Event) => {
        e.stopPropagation()
        e.preventDefault()
      }
      window.addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 400)
    }

    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || !e.isPrimary || running) return
      // Les bords restent au geste « retour » du système.
      if (e.clientX < 16 || e.clientX > window.innerWidth - 16) return
      if (ownsGesture(e.target, area)) return
      gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, horizontal: null, dx: 0, samples: [] }
    }

    const onMove = (e: PointerEvent) => {
      if (!gesture || e.pointerId !== gesture.id) return
      const dx = e.clientX - gesture.x
      const dy = e.clientY - gesture.y
      if (gesture.horizontal === null) {
        if (Math.hypot(dx, dy) < 10) return
        gesture.horizontal = Math.abs(dx) > Math.abs(dy) * 1.2
        if (!gesture.horizontal) {
          gesture = null
          return
        }
        // Les onglets imbriqués, servis en premier (les plus profonds d'abord), prennent le geste
        // s'ils ont où aller.
        if (claimed.has(e)) {
          gesture = null
          return
        }
        if (latest.current.nested) {
          if (!latest.current.canGo(dx > 0 ? -1 : 1)) {
            gesture = null
            return
          }
          claimed.add(e)
        }
        area.setPointerCapture(e.pointerId)
        const r = root()
        if (r) r.dataset.swiping = ''
      }
      const el = content()
      if (!el) return
      const width = el.clientWidth || window.innerWidth
      // On repart du point où le sens a été tranché : pas de saut de 10 px au démarrage.
      const raw = dx - Math.sign(dx) * 10
      const step: Step = raw > 0 ? -1 : 1
      gesture.dx = latest.current.canGo(step) ? raw : rubberBand(raw, width)
      gesture.samples = [...gesture.samples.slice(-4), { x: e.clientX, t: e.timeStamp }]
      place(el, gesture.dx, width)
      setProgress(gesture.dx / width)
    }

    const onEnd = (e: PointerEvent) => {
      if (!gesture || e.pointerId !== gesture.id) return
      const { dx, samples, horizontal } = gesture
      gesture = null
      const el = content()
      if (!horizontal || !el) return
      swallowClick()
      const width = el.clientWidth || window.innerWidth
      const first = samples[0]
      const last = samples.at(-1)
      const velocity = first && last && last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0
      let step = e.type === 'pointerup' ? swipeStep(dx, velocity, width) : 0
      if (step !== 0 && !latest.current.canGo(step)) step = 0

      const from = { transform: `translateX(${dx}px)`, opacity: el.style.opacity || '1' }
      if (step === 0) {
        // Pas assez loin : tout revient en place, la barre d'onglets aussi.
        release()
        running = el.animate([from, { transform: 'none', opacity: 1 }], { duration: 260, easing: EASE_OUT })
        clear(el)
        running.onfinish = running.oncancel = () => (running = null)
        return
      }
      // La pastille file dès maintenant vers l'onglet visé, avec sa transition : quand l'onglet
      // change, sa position calculée reste la même et elle ne saute pas.
      const r = root()
      if (r) delete r.dataset.swiping
      setProgress(-step)
      // Le reste du trajet, d'autant plus court que le doigt allait vite.
      const remaining = width - Math.abs(dx)
      const duration = Math.max(90, Math.min(220, Math.abs(velocity) > 0.1 ? remaining / Math.abs(velocity) : 220))
      running = el.animate([from, { transform: `translateX(${-step * width}px)`, opacity: 0 }], {
        duration,
        easing: 'cubic-bezier(0.4, 0, 1, 1)',
        fill: 'forwards',
      })
      running.onfinish = () => {
        const out = running
        running = null
        // L'écran suivant est rendu et son entrée lancée avant de lâcher l'ancien état.
        flushSync(() => latest.current.go(step))
        out?.cancel()
        clear(el)
        release()
      }
    }

    area.addEventListener('pointerdown', onDown)
    area.addEventListener('pointermove', onMove)
    area.addEventListener('pointerup', onEnd)
    area.addEventListener('pointercancel', onEnd)
    return () => {
      area.removeEventListener('pointerdown', onDown)
      area.removeEventListener('pointermove', onMove)
      area.removeEventListener('pointerup', onEnd)
      area.removeEventListener('pointercancel', onEnd)
      release()
    }
  }, [options.area, options.enabled])
}
