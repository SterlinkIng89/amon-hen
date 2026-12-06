/// <reference types="vitest" />
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Return 404 for /cache/* in Vite dev server so Wails AssetServer falls back
 * to app.CacheHandler() instead of serving Vite's SPA index.html (200 OK).
 */
const wailsCacheFallbackPlugin: Plugin = {
  name: 'wails-cache-404',
  configureServer(server) {
    server.middlewares.use('/cache', (_req, res) => {
      res.statusCode = 404
      res.end()
    })
  },
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), wailsCacheFallbackPlugin],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  }
})

