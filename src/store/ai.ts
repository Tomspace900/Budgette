import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Suggestion } from '@/domain/ai/classify'
import type { ReviewProposal } from '@/domain/ai/review'

interface AiState {
  /** Autorise Gemini à proposer des catégories qui n'existent pas encore. */
  allowNewCategories: boolean
  /** Opérations dont le classement vient d'une suggestion acceptée (synchronisé depuis Convex). */
  acceptedIds: string[]
  /** Avis par opération en attente de décision, le temps de la session. */
  suggestions: Suggestion[]
  /** Propositions de la dernière revue du mois, le temps de la session. */
  monthReview: { month: string; proposals: ReviewProposal[] } | null
  setAllowNewCategories: (allow: boolean) => void
  setSuggestions: (suggestions: Suggestion[]) => void
  setMonthReview: (review: { month: string; proposals: ReviewProposal[] } | null) => void
}

export const useAi = create<AiState>()(
  persist(
    (set) => ({
      allowNewCategories: false,
      acceptedIds: [],
      suggestions: [],
      setAllowNewCategories: (allowNewCategories) => set({ allowNewCategories }),
      setSuggestions: (suggestions) => set({ suggestions }),
      monthReview: null,
      setMonthReview: (monthReview) => set({ monthReview }),
    }),
    // Seule la préférence d'affichage reste sur l'appareil ; la clé Gemini vit sur le serveur.
    { name: 'budgette-ai-prefs', partialize: ({ allowNewCategories }) => ({ allowNewCategories }) },
  ),
)
