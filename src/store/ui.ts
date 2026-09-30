import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface UiState {
  /** Mode discret : les montants sont floutés à l'écran. */
  discreet: boolean
  toggleDiscreet: () => void
}

// Simple préférence d'affichage : localStorage suffit.
export const useUi = create<UiState>()(
  persist(
    (set) => ({
      discreet: false,
      toggleDiscreet: () => set((s) => ({ discreet: !s.discreet })),
    }),
    { name: 'budgette-ui' },
  ),
)
