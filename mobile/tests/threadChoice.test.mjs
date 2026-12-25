// KHA-146: an option (or a draft's Send) tapped inside a thread must answer in that thread, not in the bot's main chat.
// Renders the real Bubble from ChatItems.tsx, with the native parts replaced by plain stand-ins, and presses the buttons.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../src')
const SHARED = join(SRC, '../../app/src')
const need = createRequire(import.meta.url)
const ts = need('typescript')
const React = need('react')
const { renderToStaticMarkup } = need('react-dom/server')

/** The server renderer wants a third argument here that the app never needs. */
const react = { ...React, useSyncExternalStore: (_subscribe, read) => read() }

let state
let presses = []
const useGroove = Object.assign((pick) => pick(state), { getState: () => state, setState: () => {} })

/** What React itself looks up on a component: these must stay missing on a stand-in. */
const REACT_ASKS = new Set(['$$typeof', 'prototype', 'then', 'defaultProps', 'propTypes', 'displayName', 'contextType', 'contextTypes',
  'childContextTypes', 'getDerivedStateFromProps'])

/** Stands in for anything native: a capitalised name is a component that renders its children, any other name a
 *  function (or hook) that gives another stand-in. */
const native = (name) => {
  const part = /^[A-Z]/.test(name) ? ({ children }) => (typeof children === 'function' ? null : children ?? null) : () => native('value')
  return new Proxy(part, {
    get: (target, key) => {
      if (key === '__esModule') return true
      if (key === Symbol.toPrimitive) return () => 0
      if (key === Symbol.iterator) return () => [native('value'), () => {}][Symbol.iterator]() // const [value, set] = useX()
      if (typeof key === 'symbol' || key in target || REACT_ASKS.has(key)) return target[key]
      if (key === 'Pressable') return Pressable
      return native(key)
    },
  })
}
function Pressable({ children, onPress, disabled, accessibilityLabel }) {
  presses.push({ onPress, disabled: !!disabled, label: accessibilityLabel, text: renderToStaticMarkup(typeof children === 'function' ? null : children) })
  return null
}

const loaded = new Map()
const load = (file) => {
  if (loaded.has(file)) return loaded.get(file).exports
  const module = { exports: {} }
  loaded.set(file, module)
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } })
  new Function('require', 'module', 'exports', outputText)((id) => {
    if (id === 'react') return react
    if (id === 'react/jsx-runtime') return need(id)
    if (id === '../lib/store') return { useGroove }
    const base = id.startsWith('@shared/') ? join(SHARED, id.slice(8)) : id.startsWith('.') && file.startsWith(SHARED) ? join(dirname(file), id) : ''
    const found = base && [base, `${base}.ts`, `${base}.tsx`].find((f) => /\.tsx?$/.test(f) && existsSync(f))
    return found ? load(found) : native('module')
  }, module, module.exports)
  return module.exports
}
const { Bubble, ChatKey } = load(join(SRC, 'components/ChatItems.tsx'))

const bot = { profile: 'default', name: 'El Cucuy', role: '', color: '#fff', shape: 'pebble', avatar: null }
const THREAD = 'default~t1'
const question = { id: 'a1', kind: 'assistant', ts: 2, text: 'Did you mean a gram of gold, or a quote?\n\n- A gram of gold\n- I saw it on a quote' }
const draft = { id: 'a1', kind: 'assistant', ts: 2, text: '```draft\nTo: Sam\nVia: Email\nSubject: Hi\n\nSee you at five.\n```' }

/** Draws the message in `chatKey`'s chat; returns its buttons. */
const draw = (chatKey, item) => {
  presses = []
  renderToStaticMarkup(React.createElement(ChatKey.Provider, { value: chatKey }, React.createElement(Bubble, { item, bot })))
  return presses
}
const setup = (item) => {
  const sent = []
  const chats = { default: { items: [item] }, [THREAD]: { items: [item] } }
  state = { bots: [bot], reactions: {}, replyTo: {}, userName: '', chats,
    send: (key, text) => {
      sent.push([key, text])
      state = { ...state, chats: { ...state.chats, [key]: { items: [...state.chats[key].items, { id: 'u1', kind: 'user', text, ts: 3 }] } } }
    } }
  return sent
}
const button = (rows, text) => rows.find((p) => p.text.includes(text) || p.label === text)

for (const [where, key, other] of [['a thread', THREAD, 'default'], ['the main chat', 'default', THREAD]]) {
  test(`an option tapped in ${where} is sent there and shows as picked there only`, () => {
    const sent = setup(question)
    button(draw(key, question), 'A gram of gold').onPress()
    assert.deepEqual(sent, [[key, 'A gram of gold']])
    assert.equal(button(draw(key, question), 'A gram of gold').disabled, true)
    assert.equal(button(draw(other, question), 'A gram of gold').disabled, false)
  })

  test(`Send on a draft in ${where} answers there and is marked as sent there only`, () => {
    const sent = setup(draft)
    button(draw(key, draft), 'Send the draft').onPress()
    assert.equal(sent.length, 1)
    assert.equal(sent[0][0], key)
    assert.equal(button(draw(key, draft), 'Send the draft').disabled, true)
    assert.equal(button(draw(other, draft), 'Send the draft').disabled, false)
  })
}
