// KHA-151: the live browser view's addresses, and steps in plain words instead of the bot's raw code.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { cardKit } from './support/cards.mjs'

const kit = cardKit(join(import.meta.dirname, '../src'))
const { stepText } = kit.load(join(import.meta.dirname, '../src/lib/chat.ts'))
const { takeoverPath, takeoverSmallPath } = kit.load(join(import.meta.dirname, '../src/lib/takeover.ts'))

test("a step that runs the bot's code never shows the code", () => {
  const code = "from hermes_tools import web_extract\nurls=['https://www.matspar.se/tack/willys']\nprint(urls)"
  const label = "from hermes_tools import web_extract urls=['https://www.matspar.se/tack/willy..."
  assert.equal(stepText({ name: 'execute_code', args: { code }, label }), 'Running a small script')
})

test("the bot's own note on top of its code is the step's text", () => {
  const code = "# Check the live Willys yoghurt shelf\nnew_tab('https://www.willys.se')"
  assert.equal(stepText({ name: 'browser_exec', args: { code }, label: "# Check the live Willys yoghurt shelf new_tab('htt…" }), 'Check the live Willys yoghurt shelf')
  assert.equal(stepText({ name: 'execute_code', args: { code: '#!/usr/bin/env python3\nprint(1)' } }), 'Running a small script')
})

test('a command shows its program, and words written for people stay', () => {
  assert.equal(stepText({ name: 'terminal', args: { command: 'curl -s https://x.test' }, label: 'curl -s https://x.test' }), 'Running curl')
  assert.equal(stepText({ name: 'web_search', args: { query: 'yoghurt' }, label: 'Looking for yoghurt prices' }), 'Looking for yoghurt prices')
  assert.equal(stepText({ name: 'web_extract', args: { urls: ['https://www.willys.se/a'] } }), 'Reading willys.se')
})

test("the phone's room goes along with a take-over, and the small view only watches", () => {
  assert.match(takeoverPath('buyer', 'browser', '', '', false, { w: 402.3, h: 650 }), /&phone=1&w=402&h=650$/)
  assert.doesNotMatch(takeoverPath('buyer', 'desktop', '', '', false, { w: 402, h: 650 }), /phone|&w=/)
  assert.match(takeoverSmallPath('buyer'), /&watch=1&small=1$/)
})

test('the small view answers each picture, looks again when the browser closes, and stops for good', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const made = []
  globalThis.WebSocket = class { static OPEN = 1; readyState = 1; sent = []; constructor() { made.push(this) } send(m) { this.sent.push(JSON.parse(m)) } close() { this.onclose?.() } }
  const { openSmallView } = kit.load(join(import.meta.dirname, '../src/lib/smallView.ts'))
  const shown = []
  const view = openSmallView('ws://hub', (p) => shown.push(p))
  made[0].onmessage({ data: JSON.stringify({ type: 'frame', data: 'AA', w: 1, h: 1, n: 7 }) })
  assert.deepEqual(shown, [{ uri: 'data:image/jpeg;base64,AA', n: 7 }])
  view.seen(7)
  assert.deepEqual(made[0].sent, [{ t: 'ack', n: 7 }])
  made[0].onclose()
  t.mock.timers.tick(3000)
  assert.equal(made.length, 2)
  view.stop()
  t.mock.timers.tick(10000)
  assert.equal(made.length, 2, 'no new connection after the card went away')
})

test('a connection replaced by a new one can no longer report that it closed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const made = []
  globalThis.WebSocket = class { static OPEN = 1; readyState = 1; constructor() { made.push(this) } send() {} close() { this.onclose?.() } }
  const { TakeoverLink } = kit.load(join(import.meta.dirname, '../src/lib/takeover.ts'))
  const states = [], got = []
  const on = { state: (s) => states.push(s), message: (m) => got.push(m) }
  const watching = new TakeoverLink('ws://hub/a', on)
  watching.open()
  made[0].onopen()
  watching.close()
  const taking = new TakeoverLink('ws://hub/b', on)
  taking.open()
  made[1].onopen()
  made[0].onmessage({ data: '{"type":"frame"}' })
  t.mock.timers.tick(200)
  assert.deepEqual(states, ['connecting', 'open', 'closed', 'connecting', 'open'])
  assert.equal(got.length, 0)
  made[1].onclose()
  assert.equal(states.at(-1), 'closed')
})

test('a new picture tells only the picture, and the screen keeps its size object while the size stays', () => {
  const { latestPicture, sameSize } = kit.load(join(import.meta.dirname, '../src/lib/latestPicture.ts'))
  const picture = latestPicture()
  let told = 0
  const stop = picture.listen(() => { told++ })
  picture.put({ uri: 'a', n: 1 })
  assert.deepEqual([picture.get(), told], [{ uri: 'a', n: 1 }, 1])
  stop()
  picture.put({ uri: 'b', n: 2 })
  assert.deepEqual([picture.get().n, told], [2, 1])

  const size = { w: 402, h: 608 }
  assert.equal(sameSize(size, { w: 402, h: 608 }), size)
  assert.deepEqual(sameSize(size, { w: 402, h: 300 }), { w: 402, h: 300 })
  assert.deepEqual(sameSize(null, size), size)
})
