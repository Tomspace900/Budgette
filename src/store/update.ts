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

let applyUpdate: ((reload?: boolean) => Promise<void>) | undefined

/** Enregistre le service worker ; on vérifie aussi à chaque retour sur l'app, qui peut rester ouverte des jours. */
export function registerUpdates(): void {
  applyUpdate = registerSW({
    immediate: true,
    onNeedRefresh: () => {
      useUpdate.setState({ waiting: true, later: false })
      void loadReleases()
    },
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    if (useUpdate.getState().waiting) useUpdate.setState({ later: false })
    else void navigator.serviceWorker?.getRegistration().then((registration) => registration?.update())
  })
}

async function loadReleases(): Promise<void> {
  try {
    const response = await fetch('/version.json', { cache: 'no-store' })
    const next = (await response.json()) as { version: string; releases: Release[] }
    useUpdate.setState({
      version: next.version,
      releases: next.releases.filter((r) => compareVersions(r.version, __BUILD__.version) > 0),
    })
  } catch {
    // Sans le détail, la fenêtre propose quand même de redémarrer.
  }
}

/** Passe à la version qui attend et recharge l'app dessus. */
export function restart(): void {
  if (applyUpdate) void applyUpdate(true)
  else window.location.reload()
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
