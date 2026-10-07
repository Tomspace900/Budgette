/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { parseChangelog } from './src/lib/changelog.ts'

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
const releases = parseChangelog(readFileSync('CHANGELOG.md', 'utf8'))
const build = {
  version,
  commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local',
  date: new Date().toISOString(),
  notes: releases.find((r) => r.version === version)?.notes ?? [],
}

// https://vite.dev/config/
export default defineConfig({
  // Version affichée dans Réglages : permet de vérifier qu'un téléphone a bien la dernière.
  define: { __BUILD__: JSON.stringify(build) },
  plugins: [
    react(),
    tailwindcss(),
    // `version.json`, hors du cache : l'app ouverte y lit ce qu'apporte la version qui l'attend.
    {
      name: 'budgette-version',
      apply: 'build',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify({ version, commit: build.commit, releases: releases.slice(0, 20) }),
        })
      },
    },
    // Application installable et utilisable hors ligne : tout le code est mis en cache.
    VitePWA({
      // Une nouvelle version s'installe en arrière-plan puis attend : l'app propose de redémarrer.
      registerType: 'prompt',
      // L'enregistrement se fait dans `store/update.ts`.
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        cleanupOutdatedCaches: true,
      },
      manifest: {
        name: 'Budgette',
        short_name: 'Budgette',
        id: '/',
        description: 'Pilotage budgétaire personnel à trois comptes.',
        categories: ['finance'],
        lang: 'fr',
        display: 'standalone',
        start_url: '/',
        background_color: '#000000',
        theme_color: '#000000',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon-monochrome-512.png', sizes: '512x512', type: 'image/png', purpose: 'monochrome' },
        ],
      },
    }),
  ],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') },
  },
  test: {
    environment: 'node',
  },
})
