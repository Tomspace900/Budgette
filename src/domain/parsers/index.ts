import type { ParsedFile } from '../types'
import { isBoursoCsv, parseBourso } from './bourso'
import { isCaisseEpargneCsv, parseCaisseEpargne } from './caisseEpargne'
import { isTradeRepublicCsv, parseTradeRepublic } from './tradeRepublic'

/**
 * Reconnaît la banque à l'en-tête du fichier. Le nom du fichier porte le numéro de compte
 * Caisse d'Épargne. Formats décrits dans `docs/formats-exports.md`.
 */
export function parseBankCsv(text: string, fileName?: string): ParsedFile {
  if (isBoursoCsv(text)) return parseBourso(text)
  if (isTradeRepublicCsv(text)) return parseTradeRepublic(text)
  if (isCaisseEpargneCsv(text)) return parseCaisseEpargne(text, fileName)
  throw new Error(
    "Format non reconnu : seuls les exports BoursoBank, Trade Republic et Caisse d'Épargne sont pris en charge.",
  )
}

/** Les exports sont en UTF-8 ; on retombe sur Windows-1252 pour les anciens fichiers. */
export function decodeCsv(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder('windows-1252').decode(buffer)
  }
}
