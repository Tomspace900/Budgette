/** Une version de `CHANGELOG.md`, avec ce qu'elle apporte. */
export interface Release {
  version: string
  date: string
  notes: string[]
}

/** Lit `CHANGELOG.md` : un titre « ## 1.2.0 — 2026-10-07 » par version, puis ses lignes « - … ». */
export function parseChangelog(markdown: string): Release[] {
  const releases: Release[] = []
  for (const line of markdown.split('\n')) {
    const head = /^##\s+(\d+\.\d+\.\d+)\s+[—-]\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(line)
    if (head) releases.push({ version: head[1], date: head[2], notes: [] })
    else if (releases.length > 0 && /^[-*]\s+/.test(line)) releases[releases.length - 1].notes.push(line.replace(/^[-*]\s+/, '').trim())
  }
  return releases
}

/** Négatif, nul ou positif selon que `a` précède, égale ou suit `b` (« 1.10.0 » suit « 1.9.3 »). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
  }
  return 0
}
