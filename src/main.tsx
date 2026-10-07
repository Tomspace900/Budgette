import { ConvexAuthProvider } from '@convex-dev/auth/react'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { AuthGate } from './features/auth/AuthGate.tsx'
import { ConvexSync } from './features/auth/ConvexSync.tsx'
import { convex, isDemo } from './lib/convex.ts'
import { installHaptics } from './lib/haptics.ts'
import { registerUpdates } from './store/update.ts'

// Avant Convex, les données vivaient dans IndexedDB : on efface ce reliquat devenu inutile.
indexedDB.deleteDatabase('keyval-store')

installHaptics()

// Une nouvelle version s'installe en arrière-plan ; l'app propose de redémarrer dessus.
registerUpdates()

const root = createRoot(document.getElementById('root')!)

if (import.meta.env.DEV && isDemo) {
  // Relevés fictifs en mémoire, sans compte : pour vérifier l'interface en développement.
  void import('./demo.ts').then(({ loadDemo }) => {
    loadDemo()
    root.render(
      <StrictMode>
        <ConvexAuthProvider client={convex}>
          <App />
        </ConvexAuthProvider>
      </StrictMode>,
    )
  })
} else {
  root.render(
    <StrictMode>
      <ErrorBoundary>
        <ConvexAuthProvider client={convex}>
          <AuthGate>
            <ConvexSync>
              <App />
            </ConvexSync>
          </AuthGate>
        </ConvexAuthProvider>
      </ErrorBoundary>
    </StrictMode>,
  )
}
