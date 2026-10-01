import type { Transaction } from '../types'

/**
 * Référence courte et stable d'une opération, donnée au copilote à la place de son identifiant :
 * il la recopie pour citer des opérations, que l'interface retrouve ensuite d'elle-même.
 * Calculée à partir de l'identifiant (FNV-1a), elle reste valable dans l'historique du chat.
 */
export function txRef(id: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36).padStart(7, '0').slice(-7)
}

/** Index des opérations par référence courte. */
export function indexByRef(transactions: readonly Transaction[]): Map<string, Transaction> {
  return new Map(transactions.map((t) => [txRef(t.id), t]))
}

/** Graphique demandé par le copilote dans un bloc ```chart. */
export interface ChartSpec {
  type: 'bar' | 'pie'
  title?: string
  data: { label: string; value: number }[]
}

/** Lit un bloc ```chart ; `null` s'il est incomplet ou mal formé. */
export function parseChart(source: string): ChartSpec | null {
  try {
    const raw = JSON.parse(source) as Partial<ChartSpec>
    if (raw.type !== 'bar' && raw.type !== 'pie') return null
    const data = (Array.isArray(raw.data) ? raw.data : [])
      .map((d) => ({ label: d?.label, value: Number(d?.value) }))
      .filter((d): d is { label: string; value: number } => typeof d.label === 'string' && Number.isFinite(d.value))
    if (data.length === 0) return null
    return { type: raw.type, title: typeof raw.title === 'string' ? raw.title : undefined, data }
  } catch {
    return null
  }
}

/** Références citées dans un bloc ```operations, dans l'ordre et sans doublon. */
export function parseRefs(source: string): string[] {
  return [...new Set(source.match(/[0-9a-z]{7}/g) ?? [])]
}
