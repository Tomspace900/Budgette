import type { AccountType } from '../accounts'
import type { ParsedFile, TxKind } from '../types'

export interface DescribedTransaction {
  kind: TxKind
  name: string
  date?: string
}

/**
 * Adaptateur optionnel d'une banque : libellé, couleur, parseur CSV, règles Enable Banking
 * spécifiques et types d'opérations internes. Une banque absente du registre reste pleinement
 * utilisable via les règles génériques (DSP2 / ISO 20022).
 */
export interface BankAdapter {
  id: string
  displayName: string
  dotClass?: string
  textClass?: string
  /** Reconnaît un nom ASPSP Enable Banking (déjà normalisé sans accents et en minuscules). */
  matchesAspsp?: (foldedName: string) => boolean
  csv?: {
    detect: (text: string) => boolean
    parse: (text: string, fileName?: string) => ParsedFile
  }
  eb?: {
    /** Décrit une opération reçue de l'API comme le fait le relevé de la même banque. */
    describe?: (raw: string, bankType: string) => DescribedTransaction
    /** Écarte les comptes de type `CARD` dans une session (par défaut `true`). */
    skipCardAccounts?: boolean
    /** Types de comptes éligibles au connecteur Enable Banking pour cette banque. */
    connectorTypes?: readonly AccountType[]
  }
  /** Types d'opérations bruts (`bankType`) toujours internes pour cette banque. */
  internalBankTypes?: readonly string[]
}
