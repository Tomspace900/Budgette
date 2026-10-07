import { create } from 'zustand'

interface CopilotState {
  open: boolean
  /**
   * Dernière demande venue d'ailleurs (la palette) ; l'identifiant distingue deux envois du même
   * texte. `fresh` ouvre une nouvelle conversation ; un texte vide n'envoie rien.
   */
  question: { id: number; text: string; fresh?: boolean } | null
  /** Une réponse est en train d'arriver. */
  busy: boolean
  /** Une réponse est arrivée volet fermé : le bouton du copilote le signale. */
  unread: boolean
}

export const useCopilot = create<CopilotState>()(() => ({ open: false, question: null, busy: false, unread: false }))

/**
 * Ouvre le volet du copilote, en lui posant `text` s'il est donné ; `fresh` archive d'abord la
 * conversation en cours pour en commencer une nouvelle.
 */
export function openCopilot(text?: string, options: { fresh?: boolean } = {}) {
  useCopilot.setState((s) => ({
    open: true,
    unread: false,
    question: text || options.fresh ? { id: Date.now(), text: text ?? '', fresh: options.fresh } : s.question,
  }))
}

export const closeCopilot = () => useCopilot.setState({ open: false })

export const toggleCopilot = () => (useCopilot.getState().open ? closeCopilot() : openCopilot())

/** Début et fin d'une réponse ; terminée volet fermé, elle reste à lire. */
export function setCopilotBusy(busy: boolean) {
  useCopilot.setState((s) => ({ busy, unread: !busy && !s.open ? true : s.unread }))
}
