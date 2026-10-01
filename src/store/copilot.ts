import { create } from 'zustand'

interface CopilotState {
  open: boolean
  /** Dernière question venue d'ailleurs (la recherche) ; l'identifiant distingue deux envois du même texte. */
  question: { id: number; text: string } | null
  /** Une réponse est en train d'arriver. */
  busy: boolean
  /** Une réponse est arrivée volet fermé : le bouton du copilote le signale. */
  unread: boolean
}

export const useCopilot = create<CopilotState>()(() => ({ open: false, question: null, busy: false, unread: false }))

/** Ouvre le volet du copilote, en lui posant `text` s'il est donné. */
export function openCopilot(text?: string) {
  useCopilot.setState((s) => ({
    open: true,
    unread: false,
    question: text ? { id: Date.now(), text } : s.question,
  }))
}

export const closeCopilot = () => useCopilot.setState({ open: false })

export const toggleCopilot = () => (useCopilot.getState().open ? closeCopilot() : openCopilot())

/** Début et fin d'une réponse ; terminée volet fermé, elle reste à lire. */
export function setCopilotBusy(busy: boolean) {
  useCopilot.setState((s) => ({ busy, unread: !busy && !s.open ? true : s.unread }))
}
