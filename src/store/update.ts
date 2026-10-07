import { registerSW } from 'virtual:pwa-register'
import { create } from 'zustand'
import { compareVersions, type Release } from '@/lib/changelog'

interface UpdateState {
  /** Une nouvelle version est installée et attend le redémarrage. */
  waiting: boolean
  /** Son numéro et ce qu'elle apporte depuis la version ouverte, lus dans `version.json`. */
  version: string | null
  releases: Release[]
  /** « Plus tard » : la fenêtre revient au prochain retour sur l'app. */
  later: boolean
}

export const useUpdate = create<UpdateState>()(() => ({ waiting: false, version: null, releases: [], later: false }))

/** Enregistre le service worker ; on vérifie aussi à chaque retour sur l'app, qui peut rester ouverte des jours. */
export function registerUpdates(): void {
  registerSW({
    immediate: true,
    onNeedRefresh: () => void announce(),
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    if (useUpdate.getState().waiting) useUpdate.setState({ later: false })
    else void navigator.serviceWorker?.getRegistration().then((registration) => registration?.update())
  })
}

/** Une version attend : on lit ce qu'elle apporte, puis la fenêtre s'ouvre. */
async function announce(): Promise<void> {
  try {
    const response = await fetch('/version.json', { cache: 'no-store' })
    const next = (await response.json()) as { version: string; commit?: string; releases: Release[] }
    // La page tourne déjà sur ce build (chargée hors du cache) : seul le cache était en retard.
    if (next.commit === __BUILD__.commit) return void activateWaiting()
    useUpdate.setState({
      version: next.version,
      releases: next.releases.filter((r) => compareVersions(r.version, __BUILD__.version) > 0),
    })
  } catch {
    // Sans le détail, la fenêtre propose quand même de redémarrer.
  }
  useUpdate.setState({ waiting: true, later: false })
}

/**
 * Active la version qui attend. Résolu quand elle a pris la main ou est active : une page chargée
 * hors du service worker (rechargement forcé) ne voit jamais de changement de contrôleur, d'où
 * l'attente de l'état `activated` et un délai de secours.
 */
async function activateWaiting(): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration()
  const worker = registration?.waiting
  if (!worker) return
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 3000)
    const done = () => {
      clearTimeout(timer)
      resolve()
    }
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated' || worker.state === 'redundant') done()
    })
    navigator.serviceWorker.addEventListener('controllerchange', done, { once: true })
    worker.postMessage({ type: 'SKIP_WAITING' })
  })
}

/** Passe à la version qui attend et recharge l'app dessus. */
export async function restart(): Promise<void> {
  try {
    await activateWaiting()
  } finally {
    window.location.reload()
  }
}

/**
 * Cherche une version publiée. `true` si une version attend, déjà là ou trouvée à l'instant (la
 * fenêtre de mise à jour s'ouvre alors d'elle-même).
 */
export async function checkForUpdate(): Promise<boolean> {
  if (useUpdate.getState().waiting) return true
  const registration = await navigator.serviceWorker?.getRegistration()
  if (!registration) return false
  await registration.update()
  const worker = registration.installing ?? registration.waiting
  if (!worker) return false
  if (worker.state === 'installing') {
    await new Promise<void>((resolve) => {
      worker.addEventListener('statechange', () => {
        if (worker.state !== 'installing') resolve()
      })
    })
  }
  return worker.state === 'installed'
}
