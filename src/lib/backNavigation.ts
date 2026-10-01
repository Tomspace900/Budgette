/**
 * Geste « retour » du système (Android, bouton précédent du navigateur) branché sur l'app :
 * - depuis un écran autre que l'accueil, il ramène à l'accueil ; depuis l'accueil, il quitte ;
 * - quand un volet ou une palette est ouvert, il le ferme d'abord.
 *
 * Principe : l'historique contient au plus `[accueil, écran]`, plus une entrée par volet
 * ouvert. Tout passe par cette pile, y compris les fermetures faites autrement qu'au geste.
 *
 * Chaque écran a son adresse (`/operations`…) : un rechargement ou un lien rouvre le même écran,
 * avec l'accueil glissé en dessous pour que le retour y mène toujours.
 */

interface State {
  view?: string
  overlay?: number
}

/** La partie de `window` dont on a besoin ; remplaçable dans les tests. */
export interface HistoryHost {
  history: {
    readonly state: unknown
    pushState(state: unknown, unused: string, url?: string): void
    replaceState(state: unknown, unused: string, url?: string): void
    back(): void
  }
  location: { readonly pathname: string; readonly search: string }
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
  /** Partie de l'écran gardée dans l'adresse, comme l'onglet de Réglages (`/reglages/regles`). */
  section(): string | undefined
  setSection(section: string | undefined): void
}

/**
 * `paths` donne l'adresse de chaque écran (`/` pour l'accueil) ; sans elle, l'adresse ne bouge
 * pas. La requête (`?demo`) est conservée.
 */
export function createBackNavigation<V extends string>(
  host: HistoryHost,
  home: V,
  paths?: Record<V, string>,
): BackNavigation<V> {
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

  const url = (view: V, section?: string) => {
    if (!paths) return undefined
    const path = section ? `${paths[view].replace(/\/$/, '')}/${section}` : paths[view]
    return path + host.location.search
  }
  /** L'écran à l'adresse `pathname` et la partie qui suit éventuellement la sienne. */
  const parse = (pathname: string): { view: V; section?: string } | undefined => {
    if (!paths) return undefined
    for (const [view, path] of Object.entries(paths) as [V, string][]) {
      if (pathname === path) return { view }
      if (path !== '/' && pathname.startsWith(`${path}/`)) {
        return { view, section: pathname.slice(path.length + 1) || undefined }
      }
    }
    return undefined
  }

  const opened = parse(host.location.pathname)
  if (opened && state().view === opened.view) {
    // Rechargement : l'historique de l'app est intact, mais un volet ouvert ne l'est plus.
    if (state().overlay) host.history.replaceState({ view: opened.view }, '')
  } else {
    host.history.replaceState({ view: home }, '', url(home))
    if (opened && opened.view !== home) {
      host.history.pushState({ view: opened.view }, '', url(opened.view, opened.section))
    }
  }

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
        if (current === home) host.history.pushState({ view }, '', url(view))
        else host.history.replaceState({ view }, '', url(view))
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

    section: () => parse(host.location.pathname)?.section,

    setSection(section) {
      whenSettled(() => {
        const view = (state().view as V | undefined) ?? home
        host.history.replaceState(host.history.state, '', url(view, section))
      })
    },
  }
}
