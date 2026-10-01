import { create } from 'zustand'

interface TransactionSheetState {
  /** Opération affichée ; conservée après fermeture pour que le volet reste rempli pendant l'animation. */
  id: string | null
  open: boolean
}

export const useTransactionSheet = create<TransactionSheetState>()(() => ({ id: null, open: false }))

/** Ouvre le volet de détail d'une opération, depuis n'importe quelle liste. */
export const openTransaction = (id: string) => useTransactionSheet.setState({ id, open: true })
export const closeTransaction = () => useTransactionSheet.setState({ open: false })
