import type { ParsedFile } from '../types'
import { isBoursoCsv, parseBourso } from './bourso'
import { isTradeRepublicCsv, parseTradeRepublic } from './tradeRepublic'

/** Reconnaît la banque à l'en-tête du fichier. */
export function parseBankCsv(text: string): ParsedFile {
  if (isBoursoCsv(text)) return parseBourso(text)
  if (isTradeRepublicCsv(text)) return parseTradeRepublic(text)
  throw new Error('Format non reconnu : seuls les exports BoursoBank et Trade Republic sont pris en charge.')
}

/** Les exports sont en UTF-8 ; on retombe sur Windows-1252 pour les anciens fichiers. */
export function decodeCsv(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder('windows-1252').decode(buffer)
  }
}
