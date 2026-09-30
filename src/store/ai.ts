import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Suggestion } from '@/domain/ai/classify'
import { convex, reportSyncError } from '@/lib/convex'
import { api } from '../../convex/_generated/api'

interface AiState {
  /** Autorise Gemini à proposer des catégories qui n'existent pas encore. */
  allowNewCategories: boolean
  /** Opérations dont le classement vient d'une suggestion acceptée (synchronisé depuis Convex). */
  acceptedIds: string[]
  /** Opérations déjà soumises à Gemini (synchronisé depuis Convex). */
  reviewedIds: string[]
  /** Suggestions en attente de décision, le temps de la session. */
  suggestions: Suggestion[]
  setAllowNewCategories: (allow: boolean) => void
  setSuggestions: (suggestions: Suggestion[]) => void
  /** Retire des suggestions de la liste, qu'elles aient été acceptées ou ignorées. */
  dismiss: (transactionIds: string[]) => void
  /** Oublie les analyses passées pour ces opérations (ou toutes), afin de les renvoyer à Gemini. */
  forgetReviewed: (transactionIds?: string[]) => void
}

export const useAi = create<AiState>()(
  persist(
    (set, get) => ({
      allowNewCategories: false,
      acceptedIds: [],
      reviewedIds: [],
      suggestions: [],
      setAllowNewCategories: (allowNewCategories) => set({ allowNewCategories }),
      setSuggestions: (suggestions) => set({ suggestions }),
      dismiss: (transactionIds) =>
        set((s) => ({
          suggestions: s.suggestions.filter((x) => !transactionIds.includes(x.transactionId)),
        })),
      forgetReviewed: (transactionIds) => {
        const txIds = transactionIds ?? get().reviewedIds
        set((s) => ({
          reviewedIds: s.reviewedIds.filter((id) => !txIds.includes(id)),
          suggestions: [],
        }))
        if (txIds.length > 0) {
          convex.mutation(api.annotations.setReviewed, { txIds, reviewed: false }).catch(reportSyncError)
        }
      },
    }),
    // Seule la préférence d'affichage reste sur l'appareil ; la clé Gemini vit sur le serveur.
    { name: 'budgette-ai-prefs', partialize: ({ allowNewCategories }) => ({ allowNewCategories }) },
  ),
)
