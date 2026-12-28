// KHA-147: draws a real card component (Mac or iPhone) with stand-ins for everything native, and hands back its
// buttons. Fields count as filled in with TYPED, so a card's Send button works; the hub is a stand-in too.
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const SHARED = join(import.meta.dirname, '../../src')
export const TYPED = 'made-up-secret'
const FORM = { username: TYPED, password: TYPED, cardholder_name: TYPED, card_number: TYPED, expiry: TYPED, cvv: TYPED, cvc: TYPED, label: TYPED }

const REACT_ASKS = new Set(['$$typeof', 'prototype', 'then', 'defaultProps', 'propTypes', 'displayName', 'contextType', 'contextTypes',
  'childContextTypes', 'getDerivedStateFromProps'])

/** `src` is the app's src folder; `threads` are the threads its list knows, as { bot: [{ id }] }. */
export function cardKit(src) {
  const need = createRequire(join(src, 'x.js'))
  /** sucrase (the app's own test tool) where it is installed, else the iPhone app's TypeScript. */
  const compile = (text, file) => {
    try {
      return need('sucrase').transform(text, { transforms: ['typescript', 'jsx', 'imports'], jsxRuntime: 'automatic', production: true, filePath: file }).code
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error
      const ts = need('typescript')
      return ts.transpileModule(text, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
    }
  }
  const React = need('react')
  const { renderToStaticMarkup } = need('react-dom/server')
  const seen = { sent: [], calls: [], pushed: [], buttons: [] }
  let state = {}
  let params = {}
  let listed = {}

  const react = { ...React,
    useSyncExternalStore: (_subscribe, read) => read(),
    useEffect: () => {}, useLayoutEffect: () => {},
    useState: (first) => {
      const value = typeof first === 'function' ? first() : first
      const empty = value && typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length
      return [value === '' ? TYPED : empty ? { ...FORM } : value, () => {}]
    } }
  const useGroove = Object.assign((pick) => pick(state), { getState: () => state,
    setState: (next) => { state = { ...state, ...(typeof next === 'function' ? next(state) : next) } } })
  const hub = { demo: false, media: (p) => p, socket: (p) => p, call: async () => ({}),
    rest: async (path, body) => {
      if (path === '/api/threads') return { threads: listed }
      seen.calls.push([path, body])
      return { ok: true, done: body?.skip ? 'skipped' : 'done', filled: ['username', 'password'], label: 'Shop' }
    } }
  const press = (props) => {
    const { children, onPress, onClick, disabled, type } = props
    const text = typeof children === 'function' ? '' : renderToStaticMarkup(React.createElement(React.Fragment, null, children)).replace(/<[^>]*>/g, '').replaceAll('&#x27;', "'")
    seen.buttons.push({ text, disabled: !!disabled, press: onPress ?? onClick, submits: type === 'submit' })
    return null
  }
  const native = (name) => {
    const part = /^[A-Z]/.test(name) ? ({ children }) => (typeof children === 'function' ? null : children ?? null) : () => native('value')
    return new Proxy(part, { get: (target, key) => {
      if (key === '__esModule') return true
      if (key === Symbol.toPrimitive) return () => 0
      if (key === Symbol.iterator) return () => [native('value'), () => {}][Symbol.iterator]()
      if (typeof key === 'symbol' || key in target || REACT_ASKS.has(key)) return target[key]
      return key === 'Pressable' ? press : native(key)
    } })
  }
  // The Mac draws plain <button> and <form>: catch their handlers the same way.
  const real = need('react/jsx-runtime')
  const catching = (make) => (type, props, key) => {
    if (type === 'form') { seen.form = props.onSubmit; return make(type, { ...props, onSubmit: undefined }, key) }
    return make(type === 'button' ? press : type, props, key)
  }
  const jsx = { ...real, jsx: catching(real.jsx), jsxs: catching(real.jsxs) }
  const fixed = {
    react, 'react/jsx-runtime': jsx, 'react-dom': { createPortal: (node) => node },
    'expo-router': { router: { push: (to) => seen.pushed.push(to), back: () => {} }, useLocalSearchParams: () => params },
  }
  const loaded = new Map()
  const load = (file) => {
    if (loaded.has(file)) return loaded.get(file).exports
    const module = { exports: {} }
    loaded.set(file, module)
    new Function('require', 'module', 'exports', compile(readFileSync(file, 'utf8'), file))((id) => {
      if (fixed[id]) return fixed[id]
      if (id === 'zustand') return need(id)
      if (/(^|\/)lib\/store$|^\.\/store$/.test(id)) return { useGroove }
      if (/(^|\/)lib\/hub$|^\.\/hub$/.test(id)) return { hub, computerWord: () => 'Mac', isMacDesktop: () => true, pasteKeys: () => '⌘V' }
      // forward slashes: the checks below failed on Windows, where join() gives backslashes
      const base = (id.startsWith('@shared/') ? join(SHARED, id.slice(8)) : id.startsWith('.') ? join(dirname(file), id) : '')
      // Only the app's own logic is real; other components stay stand-ins, except the take-over window.
      const slashed = base.replace(/\\/g, '/')
      const found = base && (/\/lib\//.test(slashed) || /\/Takeover$/.test(slashed)) && [`${base}.ts`, `${base}.tsx`].find(existsSync)
      return found && !/\/lib\/(haptics|open|links|macShell|phoneLayout)\.ts$/.test(found.replace(/\\/g, '/')) ? load(found) : native('module')
    }, module, module.exports)
    return module.exports
  }
  const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)) }
  return {
    seen, load,
    /** What the app knows: `known` threads are in its list already, `threads` are the ones the hub has. */
    setup: ({ card, threads = {}, known = threads, route = {} }) => {
      Object.assign(seen, { sent: [], calls: [], pushed: [], buttons: [], form: undefined })
      listed = threads
      params = route
      state = { bots: [{ profile: 'chef', name: 'Chef' }, { profile: 'buyer', name: 'Buyer' }], signins: card ? [card] : [], asks: [], conn: 'open',
        say: () => {}, send: async (key, text) => { seen.sent.push([key, text]) } }
      load(join(src, 'lib/threads.ts')).useThreads.setState({ byProfile: known, loaded: true })
    },
    draw: (component, props) => { seen.buttons = []; renderToStaticMarkup(React.createElement(component, props)); return seen.buttons },
    /** Presses the button with this text (a form's submit button submits the form) and waits for what follows. */
    tap: async (text) => {
      const hit = seen.buttons.find((b) => b.text.includes(text))
      if (!hit) throw new Error(`no button "${text}" among: ${seen.buttons.map((b) => b.text).join(' | ')}`)
      if (hit.disabled) throw new Error(`"${text}" is off`)
      if (hit.submits) seen.form({ preventDefault() {} })
      else hit.press()
      await flush()
    },
  }
}

const THREAD = 'chef~t1'
const base = { id: 'c1', profile: 'chef', slug: '', url: '', site: 'https://shop.test', at: Date.now() }
/** Every card that tells the bot something, with its two buttons. */
export const CARDS = {
  'browser take-over': [{ ...base, kind: 'takeover' }, "I'm done", 'Skip'],
  'whole computer take-over': [{ ...base, kind: 'takeover', mode: 'desktop', site: '' }, "I'm done", 'Skip'],
  'sign-in': [{ ...base, kind: 'login' }, 'Sign in', 'Skip'],
  code: [{ ...base, kind: 'code' }, 'Send code', 'Skip'],
  'Add to your Vault (login)': [{ ...base, kind: 'vault-add', want: 'login' }, 'Save to Vault', 'Not now'],
  'Add to your Vault (card)': [{ ...base, kind: 'vault-add', want: 'card', site: '' }, 'Save to Vault', 'Not now'],
}
/** [where, the card's chat, threads the hub has, threads this app has listed, where the answer must go] */
export const PLACES = [
  ['a thread', THREAD, { chef: [{ id: 't1' }] }, { chef: [{ id: 't1' }] }, THREAD],
  ['a thread this app has not listed yet', THREAD, { chef: [{ id: 't1' }] }, {}, THREAD],
  ['the main chat', 'chef', { chef: [{ id: 't1' }] }, { chef: [{ id: 't1' }] }, 'chef'],
  ['an older hub (no chat on the card)', undefined, { chef: [{ id: 't1' }] }, { chef: [{ id: 't1' }] }, 'chef'],
  ['a thread that was deleted', THREAD, {}, {}, 'chef'],
]
