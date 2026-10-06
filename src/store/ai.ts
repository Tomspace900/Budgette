import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { RuleProposal, Suggestion } from '@/domain/ai/classify'

/** Règle proposée dans la revue ; décochée, elle ne sera pas créée. */
export interface ReviewRule extends RuleProposal {
  declined?: boolean
}

interface AiState {
  /** Autorise Gemini à proposer des catégories qui n'existent pas encore. */
  allowNewCategories: boolean
  /** Opérations dont le classement vient d'une suggestion acceptée (synchronisé depuis Convex). */
  acceptedIds: string[]
  /** Avis par opération en attente de décision, le temps de la session. */
  suggestions: Suggestion[]
  /** Règles proposées en attente de décision, vérifiées à leur arrivée. */
  rules: ReviewRule[]
  setAllowNewCategories: (allow: boolean) => void
  setReview: (review: { suggestions: Suggestion[]; rules: ReviewRule[] }) => void
}

export const useAi = create<AiState>()(
  persist(
    (set) => ({
      allowNewCategories: false,
      acceptedIds: [],
      suggestions: [],
      rules: [],
      setAllowNewCategories: (allowNewCategories) => set({ allowNewCategories }),
      setReview: ({ suggestions, rules }) => set({ suggestions, rules }),
    }),
    // Seule la préférence d'affichage reste sur l'appareil ; la clé Gemini vit sur le serveur.
    { name: 'budgette-ai-prefs', partialize: ({ allowNewCategories }) => ({ allowNewCategories }) },
  ),
)
