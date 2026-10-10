// En premier : le retour d'une banque est retiré de l'adresse avant toute navigation.
import './lib/bankReturn.ts'
import { ConvexAuthProvider } from '@convex-dev/auth/react'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { AuthGate } from './features/auth/AuthGate.tsx'
import { ConvexSync } from './features/auth/ConvexSync.tsx'
import { OnboardingGate } from './features/onboarding/Onboarding.tsx'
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
  void import('./demo.ts').then(({ loadBlank, loadDemo }) => {
    // `/?demo&onboarding` : une base vierge, pour parcourir le démarrage.
    if (new URLSearchParams(window.location.search).has('onboarding')) loadBlank()
    else loadDemo()
    root.render(
      <StrictMode>
        <ConvexAuthProvider client={convex}>
          <OnboardingGate>
            <App />
          </OnboardingGate>
        </ConvexAuthProvider>
      </StrictMode>,
    )
  })
} else {
  root.render(
    <StrictMode>
      <ErrorBoundary>
        {/* `?code=` au retour d'une banque (Enable Banking) : ce n'est pas une connexion à l'app. */}
        <ConvexAuthProvider client={convex} shouldHandleCode={false}>
          <AuthGate>
            <ConvexSync>
              <OnboardingGate>
                <App />
              </OnboardingGate>
            </ConvexSync>
          </AuthGate>
        </ConvexAuthProvider>
      </ErrorBoundary>
    </StrictMode>,
  )
}
