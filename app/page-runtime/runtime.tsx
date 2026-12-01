/**
 * The page runtime: draws a bot's `.page.tsx` the way Grok Bot draws its pages (Owner's page guide, 2026-11-22).
 * A page is one React file with a default export, using Tailwind classes, recharts and lucide-react, with its data
 * inside the file. The hub's /api/page/view shell loads this script (built to dist/page-runtime/runtime.js) and the
 * Tailwind browser build, then calls GroovePage.mount(root, source). The file is compiled here with sucrase and run
 * with only these libraries available; it has no network (the shell's CSP) and no access to the app.
 */
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as ReactDOMClient from 'react-dom/client'
import * as JsxRuntime from 'react/jsx-runtime'
import * as Recharts from 'recharts'
import * as Lucide from 'lucide-react'
import { transform } from 'sucrase'
import * as Kit from './kit'
import { KIT } from './kit'

const MODULES: Record<string, unknown> = {
  react: React,
  'react-dom': ReactDOM,
  'react-dom/client': ReactDOMClient,
  'react/jsx-runtime': JsxRuntime,
  'react/jsx-dev-runtime': JsxRuntime,
  recharts: Recharts,
  'lucide-react': Lucide,
  // Groove's page kit (kit.tsx). The other names are what pages written for Grok Bot's kit may import from.
  '@groove/page': Kit,
  'groove/page': Kit,
  'cursor/canvas': Kit,
  '@cursor/canvas': Kit,
}

function Problem({ title, detail }: { title: string; detail: string }) {
  return (
    <div style={{ font: '15px system-ui', color: '#d4d4d8', padding: 24, maxWidth: 640, margin: '0 auto' }}>
      <p style={{ fontWeight: 600, fontSize: 17, margin: '8px 0' }}>{title}</p>
      <pre style={{ whiteSpace: 'pre-wrap', color: '#a1a1aa', fontSize: 13, lineHeight: 1.5 }}>{detail}</pre>
      <p style={{ color: '#71717a', fontSize: 13 }}>Ask the bot to fix the page; it can read this message.</p>
    </div>
  )
}

class Guard extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() {
    return this.state.error ? <Problem title="This page hit an error while drawing." detail={String(this.state.error.message || this.state.error)} /> : this.props.children
  }
}

function compile(source: string): React.ComponentType {
  const code = transform(source, {
    transforms: ['typescript', 'jsx', 'imports'],
    jsxRuntime: 'automatic',
    production: true,
    filePath: 'page.tsx',
  }).code
  const module = { exports: {} as Record<string, unknown> }
  const require = (name: string) => {
    if (name in MODULES) return MODULES[name]
    throw new Error(`The page imports "${name}". Pages can use the page kit (no import needed), react, recharts and lucide-react.`)
  }
  // The kit's parts are also plain names in the page, as in Grok's pages, so a page needs no import line. The code
  // runs in its own block so a page may still declare a name of its own (const theme = useGrokTheme()).
  const names = Object.keys(KIT)
  new Function('require', 'module', 'exports', 'React', ...names, `{
${code}
}`)(require, module, module.exports, React, ...names.map((n) => (KIT as Record<string, unknown>)[n]))
  const Page = (module.exports.default ?? module.exports.App ?? module.exports.Page) as React.ComponentType | undefined
  if (typeof Page !== 'function') throw new Error('The page file has no default export (export default function App() { ... }).')
  return Page
}

function mount(root: HTMLElement, source: string) {
  const app = ReactDOMClient.createRoot(root)
  try {
    const Page = compile(source)
    app.render(<Guard><Page /></Guard>)
  } catch (e) {
    app.render(<Problem title="This page could not be built." detail={String((e as Error).message || e)} />)
  }
  // Links leave the page in a new window (the app opens them in the browser), never inside the frame.
  root.addEventListener('click', (ev) => {
    const a = (ev.target as HTMLElement).closest?.('a[href]') as HTMLAnchorElement | null
    if (a && /^https?:/i.test(a.href)) { a.target = '_blank'; a.rel = 'noopener noreferrer' }
  })
}

;(window as unknown as { GroovePage: unknown }).GroovePage = { mount }
