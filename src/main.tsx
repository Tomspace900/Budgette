import { ConvexAuthProvider } from '@convex-dev/auth/react'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { AuthGate } from './features/auth/AuthGate.tsx'
import { ConvexSync } from './features/auth/ConvexSync.tsx'
import { convex } from './lib/convex.ts'

// Avant Convex, les données vivaient dans IndexedDB : on efface ce reliquat devenu inutile.
indexedDB.deleteDatabase('keyval-store')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConvexAuthProvider client={convex}>
      <AuthGate>
        <ConvexSync>
          <App />
        </ConvexSync>
      </AuthGate>
    </ConvexAuthProvider>
  </StrictMode>,
)
