import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** In `vite dev` the page is not served by the hub, so the hub address and token are read from
 *  the hub's local state file. Nothing is baked into production builds. */
function devHub(): { url: string; token: string } | null {
  try {
    const dir = process.env.GROOVE_STATE_DIR ?? join(process.env.LOCALAPPDATA ?? '', 'GrooveBot')
    const state = JSON.parse(readFileSync(join(dir, 'hub-state.json'), 'utf8'))
    return { url: `http://127.0.0.1:${process.env.GROOVE_HUB_PORT ?? '7430'}`, token: state.token }
  } catch {
    return null
  }
}

export default defineConfig(({ command }) => ({
  plugins: [react()],
  clearScreen: false,
  define: {
    __DEV_HUB__: JSON.stringify(command === 'serve' ? devHub() : null),
    __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf8')).version),
  },
  server: { port: 5183, strictPort: true, host: '127.0.0.1' },
  build: {
    target: 'es2022',
    // Keep light-dark() native. Lowering it to variable tricks left dark boxes behind when the theme was switched
    // on the web (4 Dec 2026).
    cssTarget: ['chrome123', 'edge123', 'safari17.5', 'firefox120'],
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules')) {
            if (id.includes('@tiptap') || id.includes('prosemirror')) return 'editor'
            if (id.includes('react-markdown') || id.includes('remark') || id.includes('micromark') || id.includes('mdast') || id.includes('hast') || id.includes('unified')) return 'markdown'
            if (id.includes('motion')) return 'motion'
            return 'vendor'
          }
        },
      },
    },
  },
}))
