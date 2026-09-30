// Installe sur Convex les réglages personnels gardés dans `private/settings.json` (hors dépôt).
// Usage : pnpm seed [--prod] [--overwrite]
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const FILE = 'private/settings.json'
if (!existsSync(FILE)) {
  console.error(`${FILE} est introuvable : rien à installer.`)
  process.exit(1)
}
const flags = process.argv.slice(2)
const args = JSON.stringify({
  settings: JSON.parse(readFileSync(FILE, 'utf8')),
  overwrite: flags.includes('--overwrite'),
})
execFileSync(
  'pnpm',
  ['exec', 'convex', 'run', ...(flags.includes('--prod') ? ['--prod'] : []), 'settings:seed', args],
  { stdio: 'inherit' },
)
