/** Plage contiguë `[start, end]` dans `tokens` dont la jointure par espace correspond à `value`. */
export function findTokenRange(tokens: readonly string[], value: string): [number, number] | null {
  const target = value.trim().replace(/\s+/g, ' ').toLowerCase()
  if (!target) return null
  const lower = tokens.map((t) => t.toLowerCase())
  for (let start = 0; start < lower.length; start++) {
    let joined = ''
    for (let end = start; end < lower.length; end++) {
      joined = end === start ? lower[end] : `${joined} ${lower[end]}`
      if (joined === target) return [start, end]
      if (joined.length >= target.length) break
    }
  }
  return null
}

/**
 * Met à jour une plage contiguë après clic sur l'indice `idx` :
 * - aucune plage : démarre `[idx, idx]`
 * - seul mot sélectionné : vide la sélection
 * - borne de la plage : la retire
 * - hors plage : étend la plage de façon contiguë jusqu'à `idx`
 * - intérieur de la plage : recentre sur `[idx, idx]`
 */
export function nextTokenRange(range: [number, number] | null, idx: number): [number, number] | null {
  if (!range) return [idx, idx]
  const [start, end] = range
  if (idx === start && idx === end) return null
  if (idx === start) return [start + 1, end]
  if (idx === end) return [start, end - 1]
  if (idx < start) return [idx, end]
  if (idx > end) return [start, idx]
  return [idx, idx]
}
