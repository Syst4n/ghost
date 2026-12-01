// Builds the page runtime (runtime.tsx) into dist/page-runtime/runtime.js as one script, plus the Tailwind
// browser build next to it. Run after the app build (`pnpm build` does both), so the app build doesn't wipe it.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { copyFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const out = join(__dirname, '..', 'dist', 'page-runtime')
const require = createRequire(import.meta.url)

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'copy-tailwind-browser',
      closeBundle() {
        mkdirSync(out, { recursive: true })
        copyFileSync(require.resolve('@tailwindcss/browser'), join(out, 'tailwind.js'))
      },
    },
  ],
  define: { 'process.env.NODE_ENV': '"production"' },
  publicDir: false,
  build: {
    minify: true,
    outDir: out,
    emptyOutDir: true,
    target: 'es2020',
    lib: { entry: join(__dirname, 'runtime.tsx'), formats: ['iife'], name: 'GroovePageRuntime', fileName: () => 'runtime.js' },
    chunkSizeWarningLimit: 4000,
  },
})
