import { BANK_ADAPTERS } from '../banks'
import type { ParsedFile } from '../types'

/**
 * Reconnaît la banque à l'en-tête du fichier. Le nom du fichier porte le numéro de compte
 * Caisse d'Épargne. Formats décrits dans `docs/formats-exports.md`.
 */
export function parseBankCsv(text: string, fileName?: string): ParsedFile {
  for (const adapter of BANK_ADAPTERS) {
    if (adapter.csv?.detect(text)) return adapter.csv.parse(text, fileName)
  }
  const supported = BANK_ADAPTERS.filter((a) => a.csv).map((a) => a.displayName)
  const list =
    supported.length > 1
      ? `${supported.slice(0, -1).join(', ')} et ${supported.at(-1)}`
      : (supported[0] ?? '')
  throw new Error(`Format non reconnu : seuls les exports ${list} sont pris en charge.`)
}

/** Les exports sont en UTF-8 ; on retombe sur Windows-1252 pour les anciens fichiers. */
export function decodeCsv(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder('windows-1252').decode(buffer)
  }
}
