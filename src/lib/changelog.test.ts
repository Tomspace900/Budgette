import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { compareVersions, parseChangelog } from './changelog'

describe('journal des versions', () => {
  it('lit les titres et leurs lignes', () => {
    const releases = parseChangelog('# Journal\n\n## 1.1.0 — 2026-10-08\n- Une\n- Deux\n\n## 1.0.0 — 2026-10-07\n- Trois\n')
    expect(releases).toEqual([
      { version: '1.1.0', date: '2026-10-08', notes: ['Une', 'Deux'] },
      { version: '1.0.0', date: '2026-10-07', notes: ['Trois'] },
    ])
  })

  it('compare les versions nombre par nombre', () => {
    expect(compareVersions('1.10.0', '1.9.3')).toBeGreaterThan(0)
    expect(compareVersions('1.0.1', '1.0.1')).toBe(0)
    expect(compareVersions('1.0.1', '1.1.0')).toBeLessThan(0)
  })

  it('CHANGELOG.md commence par la version de package.json, puis descend', () => {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
    const releases = parseChangelog(readFileSync('CHANGELOG.md', 'utf8'))
    expect(releases[0]?.version).toBe(version)
    expect(releases.every((r) => r.notes.length > 0)).toBe(true)
    for (let i = 1; i < releases.length; i++) {
      expect(compareVersions(releases[i - 1].version, releases[i].version)).toBeGreaterThan(0)
    }
  })
})
