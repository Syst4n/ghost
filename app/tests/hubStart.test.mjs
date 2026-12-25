import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@tauri-apps/api/core') return { url: 'data:text/javascript,export const invoke = (...a) => globalThis.invokeStub(...a)', shortCircuit: true }
    try {
      return next(specifier, context)
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.startsWith('.') || /\.[a-z]+$/i.test(specifier)) throw error
      return next(specifier + '.ts', context)
    }
  },
})

// The app's own reconnect timers don't keep the test running.
const loose = (start) => (...args) => { const timer = start(...args); timer.unref(); return timer }
const page = () => {
  globalThis.window = { __TAURI_INTERNALS__: {}, addEventListener() {}, setTimeout: loose(setTimeout), clearTimeout, setInterval: loose(setInterval), clearInterval }
  globalThis.document = { hidden: false, addEventListener() {}, querySelector: () => null }
  globalThis.location = { hash: '', search: '', origin: 'tauri://localhost', protocol: 'tauri:', hostname: 'localhost', pathname: '/' }
  globalThis.localStorage = globalThis.window.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
  globalThis.sessionStorage = globalThis.window.sessionStorage = globalThis.localStorage
  globalThis.WebSocket = class { static OPEN = 1; readyState = 0; addEventListener() {} close() {} }
}
page()
const { HubClient } = await import('../src/lib/hub.ts')

test('a question asked before the hub is found waits and goes to the hub, not to the app itself (KHA-159)', async () => {
  page()
  let answer
  globalThis.invokeStub = () => new Promise((done) => { answer = done })
  const asked = []
  globalThis.fetch = async (url) => { asked.push(url); return { ok: true, status: 200, json: async () => ({ items: [] }) } }
  const hub = new HubClient()
  void hub.start()
  const reply = hub.rest('/api/bot-edits')
  await new Promise((done) => setTimeout(done, 20))
  assert.deepEqual(asked, [])
  answer({ url: 'http://127.0.0.1:7430/', token: 't' })
  assert.deepEqual(await reply, { items: [] })
  assert.deepEqual(asked, ['http://127.0.0.1:7430/api/bot-edits'])
})

test('without a hub a question fails instead of getting the app\'s own page as its answer', async () => {
  page()
  globalThis.invokeStub = async () => { throw new Error('no hub') }
  globalThis.fetch = async () => { throw new Error('asked the app itself') }
  const hub = new HubClient()
  const started = hub.start()
  await assert.rejects(hub.rest('/api/bot-edits'), /not connected to a hub/)
  await started
})
