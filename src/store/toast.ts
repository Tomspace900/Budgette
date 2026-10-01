import { create } from 'zustand'

export interface Toast {
  id: number
  message: string
  tone: 'default' | 'error'
  /** Action proposée dans le toast, le plus souvent « Annuler ». */
  action?: { label: string; run: () => void }
}

interface ToastState {
  toasts: Toast[]
  dismiss: (id: number) => void
}

export const useToasts = create<ToastState>()((set) => ({
  toasts: [],
  dismiss: (id) => set(({ toasts }) => ({ toasts: toasts.filter((t) => t.id !== id) })),
}))

let nextId = 1

/** Message bref en bas de l'écran ; il disparaît seul, un peu plus tard s'il propose une action. */
export function toast(message: string, options: Omit<Partial<Toast>, 'id' | 'message'> = {}): void {
  const id = nextId++
  // Trois toasts au plus : le plus ancien laisse sa place.
  useToasts.setState(({ toasts }) => ({
    toasts: [...toasts, { id, message, tone: options.tone ?? 'default', action: options.action }].slice(-3),
  }))
  setTimeout(() => useToasts.getState().dismiss(id), options.action ? 6000 : 4000)
}

/** Toast d'une action déjà faite, avec de quoi la défaire. */
export function toastUndo(message: string, undo: () => void): void {
  toast(message, { action: { label: 'Annuler', run: undo } })
}
