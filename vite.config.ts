/// <reference types="vitest/config" />
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  // Version affichée dans Réglages : permet de vérifier qu'un téléphone a bien la dernière.
  define: {
    __BUILD__: JSON.stringify({
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local',
      date: new Date().toISOString(),
    }),
  },
  plugins: [
    react(),
    tailwindcss(),
    // Application installable et utilisable hors ligne : tout le code est mis en cache.
    VitePWA({
      registerType: 'autoUpdate',
      // L'enregistrement se fait dans `main.tsx`, qui recharge l'app quand une version arrive.
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // La nouvelle version prend la main tout de suite, y compris sur l'app déjà ouverte.
        skipWaiting: true,
        clientsClaim: true,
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
