import { describe, expect, it } from 'vitest'
import { createBackNavigation, type HistoryHost } from './backNavigation'

type View = 'home' | 'list' | 'settings'

/** Historique de navigateur simulé : `back()` est asynchrone, comme le vrai. */
function fakeHost() {
  const entries: unknown[] = [null]
  let index = 0
  const listeners: ((event: { state: unknown }) => void)[] = []
  let exited = false
  const host: HistoryHost = {
    history: {
      get state() {
        return entries[index]
      },
      pushState(state) {
        entries.splice(index + 1)
        entries.push(state)
        index++
      },
      replaceState(state) {
        entries[index] = state
      },
      back() {
        queueMicrotask(() => {
          if (index === 0) {
            exited = true
            return
          }
          index--
          listeners.forEach((listener) => listener({ state: entries[index] }))
        })
      },
    },
    addEventListener: (_type, listener) => listeners.push(listener),
  }
  return { host, length: () => index + 1, exited: () => exited }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup() {
  const fake = fakeHost()
  const nav = createBackNavigation<View>(fake.host, 'home')
  const seen: View[] = []
  nav.onChange((view) => seen.push(view))
  /** Le geste retour de l'utilisateur. */
  const userBack = async () => {
    fake.host.history.back()
    await settle()
  }
  return { ...fake, nav, seen, userBack }
}

describe('geste retour : écrans', () => {
  it("revient à l'accueil depuis un écran, puis quitte", async () => {
    const { nav, userBack, exited, seen } = setup()
    nav.go('list')
    expect(nav.current()).toBe('list')
    await userBack()
    expect(nav.current()).toBe('home')
    expect(seen).toEqual(['list', 'home'])
    await userBack()
    expect(exited()).toBe(true)
  })

  it("passer d'un écran à l'autre n'empile pas : un seul retour ramène à l'accueil", async () => {
    const { nav, userBack, length } = setup()
    nav.go('list')
    nav.go('settings')
    nav.go('list')
    expect(length()).toBe(2)
    await userBack()
    expect(nav.current()).toBe('home')
  })

  it("revenir à l'accueil par un onglet dépile au lieu d'empiler", async () => {
    const { nav, userBack, length, exited } = setup()
    nav.go('settings')
    nav.go('home')
    await settle()
    expect(nav.current()).toBe('home')
    expect(length()).toBe(1)
    await userBack()
    expect(exited()).toBe(true)
  })
})

describe('geste retour : volets', () => {
  it('ferme le volet sans changer d\'écran', async () => {
    const { nav, userBack } = setup()
    nav.go('list')
    let open = true
    nav.openOverlay(() => (open = false))
    await userBack()
    expect(open).toBe(false)
    expect(nav.current()).toBe('list')
    await userBack()
    expect(nav.current()).toBe('home')
  })

  it("un volet fermé par son bouton ne laisse pas d'entrée fantôme", async () => {
    const { nav, userBack, length } = setup()
    nav.go('list')
    const overlay = nav.openOverlay(() => {})
    expect(length()).toBe(3)
    overlay.dismiss()
    await settle()
    expect(length()).toBe(2)
    await userBack()
    expect(nav.current()).toBe('home')
  })

  it.each(['avant', 'après'])(
    "une commande de la palette qui change d'écran, la palette se fermant %s la navigation",
    async (order) => {
      const { nav, userBack, length, exited } = setup()
      let open = true
      const palette = nav.openOverlay(() => (open = false))
      if (order === 'avant') palette.dismiss()
      nav.go('settings')
      // React ne retire le volet qu'au rendu suivant : la fermeture arrive alors après.
      if (order === 'après') palette.dismiss()
      await settle()
      expect(nav.current()).toBe('settings')
      expect(length()).toBe(2)
      if (order === 'après') expect(open).toBe(false)
      await userBack()
      expect(nav.current()).toBe('home')
      await userBack()
      expect(exited()).toBe(true)
    },
  )

  it('deux volets empilés se ferment un par un', async () => {
    const { nav, userBack } = setup()
    const closed: string[] = []
    nav.openOverlay(() => closed.push('volet'))
    nav.openOverlay(() => closed.push('palette'))
    await userBack()
    expect(closed).toEqual(['palette'])
    await userBack()
    expect(closed).toEqual(['palette', 'volet'])
  })

  it('un volet ouvert puis refermé aussitôt (double rendu de React) reste cohérent', async () => {
    const { nav, userBack, exited } = setup()
    nav.openOverlay(() => {}).dismiss()
    let open = true
    nav.openOverlay(() => (open = false))
    await settle()
    await userBack()
    expect(open).toBe(false)
    expect(nav.current()).toBe('home')
    expect(exited()).toBe(false)
    await userBack()
    expect(exited()).toBe(true)
  })
})
