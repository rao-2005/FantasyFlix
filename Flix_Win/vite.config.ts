import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron'
import renderer from 'vite-plugin-electron-renderer'
import { resolve } from 'path'

export default defineConfig({
  base: process.env.VERCEL ? '/' : './',
  plugins: [
    react(),
    electron([
      {
        entry: 'electron/main.ts',
        vite: {
          build: {
            sourcemap: true,
            minify: false,
            rollupOptions: {
              // These must NOT be bundled — they must resolve at runtime from
              // node_modules via lazyRequire (CommonJS require). Bundling them
              // breaks resolution inside app.asar in packaged builds.
              external: [
                'electron',
                'electron-log',
                'electron-updater',
                '@ghostery/adblocker-electron',
                'cross-fetch',
              ],
            },
          },
        },
      },
      {
        entry: 'electron/preload.ts',
        onstart(options) {
          options.reload()
        },
        vite: {
          build: {
            sourcemap: 'inline',
            minify: false,
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
    ]),
    renderer(),
  ],
})
