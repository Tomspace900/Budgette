import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface UiState {
  /** Retours haptiques (vibrations brèves) sur les appareils qui les permettent. */
  haptics: boolean
  setHaptics: (enabled: boolean) => void
}

// Préférences propres à cet appareil : localStorage suffit.
export const useUi = create<UiState>()(
  persist(
    (set) => ({
      haptics: true,
      setHaptics: (haptics) => set({ haptics }),
    }),
    { name: 'budgette-ui' },
  ),
)
