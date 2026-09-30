/**
 * Geste « retour » du système (Android, bouton précédent du navigateur) branché sur l'app :
 * - depuis un écran autre que l'accueil, il ramène à l'accueil ; depuis l'accueil, il quitte ;
 * - quand un volet ou une palette est ouvert, il le ferme d'abord.
 *
 * Principe : l'historique contient au plus `[accueil, écran]`, plus une entrée par volet
 * ouvert. Tout passe par cette pile, y compris les fermetures faites autrement qu'au geste.
 */

interface State {
  view?: string
  overlay?: number
}

/** La partie de `window` dont on a besoin ; remplaçable dans les tests. */
export interface HistoryHost {
  history: {
    readonly state: unknown
    pushState(state: unknown, unused: string): void
    replaceState(state: unknown, unused: string): void
    back(): void
  }
  addEventListener(type: 'popstate', listener: (event: { state: unknown }) => void): void
}

export interface BackNavigation<V extends string> {
  /** Écran courant d'après l'historique. */
  current(): V
  /** Change d'écran. `onChange` est aussi appelé quand le geste retour change l'écran. */
  go(view: V): void
  onChange(listener: (view: V) => void): () => void
  /** Déclare un volet ouvert ; `close` est appelé si le geste retour doit le fermer. */
  openOverlay(close: () => void): { dismiss(): void }
}

export function createBackNavigation<V extends string>(host: HistoryHost, home: V): BackNavigation<V> {
  const state = () => (host.history.state ?? {}) as State
  const listeners = new Set<(view: V) => void>()
  const overlays = new Map<number, () => void>()
  let depth = 0
  // `history.back()` est asynchrone : tant qu'un retour déclenché par l'app n'a pas abouti,
  // on met en attente ce qui modifierait l'historique.
  let pendingBacks = 0
  const waiting: (() => void)[] = []

  const whenSettled = (run: () => void) => {
    if (pendingBacks > 0) waiting.push(run)
    else run()
  }
  const back = () => {
    pendingBacks++
    host.history.back()
  }
  const notify = (view: V) => listeners.forEach((listener) => listener(view))

  host.history.replaceState({ view: home }, '')

  host.addEventListener('popstate', (event) => {
    const next = (event.state ?? {}) as State
    const level = next.overlay ?? 0
    // Ferme les volets plus profonds que l'entrée où l'on vient d'arriver.
    for (const [overlayDepth, close] of [...overlays]) {
      if (overlayDepth <= level) continue
      overlays.delete(overlayDepth)
      depth = Math.min(depth, overlayDepth - 1)
      close()
    }
    notify((next.view as V | undefined) ?? home)

    if (pendingBacks > 0 && --pendingBacks === 0) waiting.splice(0).forEach((run) => run())
  })

  return {
    current: () => (state().view as V | undefined) ?? home,

    go(view) {
      // Changer d'écran depuis un volet (une commande de la palette) : on ferme d'abord les
      // volets et on retire leurs entrées, sinon le nouvel écran s'empilerait par-dessus.
      if (overlays.size > 0) {
        const open = [...overlays.values()]
        overlays.clear()
        depth = 0
        open.forEach((close) => {
          close()
          back()
        })
      }
      whenSettled(() => {
        const current = (state().view as V | undefined) ?? home
        if (view === current) return
        // L'accueil est toujours juste en dessous : y revenir, c'est dépiler.
        if (view === home) return back()
        if (current === home) host.history.pushState({ view }, '')
        else host.history.replaceState({ view }, '')
        notify(view)
      })
    },

    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    openOverlay(close) {
      let overlayDepth: number | null = null
      let cancelled = false
      whenSettled(() => {
        if (cancelled) return
        overlayDepth = ++depth
        overlays.set(overlayDepth, close)
        host.history.pushState({ ...state(), overlay: overlayDepth }, '')
      })
      return {
        // Fermé autrement que par le geste retour : on retire l'entrée ajoutée.
        dismiss() {
          cancelled = true
          if (overlayDepth === null || !overlays.has(overlayDepth)) return
          overlays.delete(overlayDepth)
          depth = overlayDepth - 1
          back()
        },
      }
    },
  }
}
