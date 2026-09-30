import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface UiState {
  /** Mode discret : les montants sont floutés à l'écran. */
  discreet: boolean
  toggleDiscreet: () => void
  /** Retours haptiques (vibrations brèves) sur les appareils qui les permettent. */
  haptics: boolean
  setHaptics: (enabled: boolean) => void
}

// Préférences propres à cet appareil : localStorage suffit.
export const useUi = create<UiState>()(
  persist(
    (set) => ({
      discreet: false,
      toggleDiscreet: () => set((s) => ({ discreet: !s.discreet })),
      haptics: true,
      setHaptics: (haptics) => set({ haptics }),
    }),
    { name: 'budgette-ui' },
  ),
)
