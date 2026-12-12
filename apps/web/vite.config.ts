import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import checker from 'vite-plugin-checker'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vite'
import path from 'path'

export default defineConfig(({ command }) => {
  const coreScripts = new Set<string>()
  return ({
  // The Tauri desktop shell serves the standard web build from tauri.localhost,
  // so a single base ("/") works for both web and desktop.
  base: '/',
  // Server URL baked in at build time for the desktop app (from VITE_SERVER_URL,
  // which the release script derives from UPDATE_PUBLIC_URL). Injected as compile-time
  // constants so they work under both Vite and the SWC/CommonJS jest transform, which
  // cannot parse `import.meta`. Consumers guard with `typeof` for the jest case.
  define: {
    __JABLU_SERVER_URL__: JSON.stringify(process.env.VITE_SERVER_URL ?? ''),
    __JABLU_DEV__: JSON.stringify(command === 'serve')
  },
  plugins: [
    {
      name: 'core-offline-shell',
      generateBundle(_options, bundle) {
        coreScripts.clear()
        const visit = (name: string) => {
          if (coreScripts.has(name)) return
          const chunk = bundle[name]
          if (!chunk || chunk.type !== 'chunk') return
          coreScripts.add(name)
          for (const dependency of chunk.imports) visit(dependency)
        }
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue
          // Login, chat, and locale resources work offline from installation.
          // Follow static imports only; optional features cache on first use.
          if (chunk.isEntry || chunk.moduleIds.some(id =>
            id.endsWith('/components/layout/MainLayout.tsx') ||
            id.endsWith('/components/notifications/InboxWorkspace.tsx') ||
            id.includes('/workbox-window/') ||
            id.includes('/i18n/locales/'))) visit(chunk.fileName)
        }
      }
    },
    react(),
    tailwindcss(),
    checker({
      typescript: {
        tsconfigPath: './tsconfig.app.json',
        // The `typescript` package is the 6.0 API so Nest and tsup can load it.
        // Type-checking uses the TypeScript 7 binary.
        typescriptPath: '@typescript/native'
      }
    }),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'favicon.ico', 'favicon-16x16.png', 'favicon-32x32.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'Jablu',
        short_name: 'Jablu',
        description: 'Self-hosted chat platform',
        theme_color: '#0f1017',
        background_color: '#0f1017',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        id: '/',
        prefer_related_applications: false,
        related_applications: [{ platform: 'webapp', url: '/manifest.webmanifest' }],
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: 'pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        manifestTransforms: [async entries => {
          if (!coreScripts.size) throw new Error('Missing core offline shell graph')
          return { manifest: entries.filter(entry => !entry.url.endsWith('.js') || coreScripts.has(entry.url)), warnings: [] }
        }]
      },
      devOptions: {
        enabled: true,
        type: 'module'
      }
    })
  ],
  build: {
    sourcemap: false,
    rolldownOptions: {
      output: {
        ...(command === 'build'
          ? {
              minify: {
                compress: {
                  dropConsole: true,
                  dropDebugger: true
                }
              }
            }
          : {}),
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined
          // Let the bundler place markdown behind the authenticated layout.
          // A forced shared markdown chunk pulled its common dependencies into
          // login's graph even when no markdown component was rendered.
          if (id.includes('livekit-client')) return 'livekit'
          if (id.includes('socket.io-client')) return 'socket-io'
          if (id.includes('@emoji-mart')) return 'emoji-mart'
          if (id.includes('simplebar')) return 'simplebar'
          if (id.includes('@dnd-kit')) return 'dnd-kit'
          if (id.includes('react-router')) return 'react-router'
          if (/node_modules\/(react-dom|scheduler)\//.test(id) || /node_modules\/react\//.test(id)) {
            return 'react-vendor'
          }
          return undefined
        }
      }
    }
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src')
    }
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true
      },
      '/uploads': {
        target: 'http://localhost:3001',
        changeOrigin: true
      }
    }
  }
  })
})
