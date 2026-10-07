/** Injecté par `vite.config.ts` au moment du build. */
declare const __BUILD__: {
  /** Version de `package.json`, en tête de `CHANGELOG.md`. */
  version: string
  commit: string
  date: string
  /** Ce qu'apporte cette version, d'après `CHANGELOG.md`. */
  notes: string[]
}
