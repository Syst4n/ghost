import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { GLIDE_MAX_MS, createGlide } from '../src/lib/glide.ts'
import { gapBetween, justSent } from '../src/lib/workRows.ts'

function setup(left = 100) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const state = { left, starts: [] }
  const glide = createGlide({ start: (why) => state.starts.push(why), left: () => state.left, now: () => Date.now() })
  return { state, glide, wait: (ms) => mock.timers.tick(ms) }
}

test('asking again during a move never restarts it', (t) => {
  t.after(() => mock.timers.reset())
  const { state, glide, wait } = setup()
  for (const why of ['row', 'stick', 'content-stick']) glide.to(why)
  wait(140); glide.to('stick')
  wait(130); glide.to('row')
  assert.deepEqual(state.starts, ['row'])
  wait(40); state.left = 0; glide.still()
  assert.deepEqual(state.starts, ['row'], 'at the end: nothing more to do')
  assert.equal(glide.moving(), false)
})

test('what came in during a move is shown right after it, in one more move', (t) => {
  t.after(() => mock.timers.reset())
  const { state, glide, wait } = setup()
  glide.to('row')
  wait(150); state.left = 122; glide.to('content'); glide.to('row')
  wait(150); state.left = 22; glide.still()
  assert.deepEqual(state.starts, ['row', 'row'])
})

test('a finished that belongs to an earlier move is ignored, and a lost one does not block the chat', (t) => {
  t.after(() => mock.timers.reset())
  const { state, glide, wait } = setup()
  glide.to('row'); wait(20); glide.still()
  assert.equal(glide.moving(), true)
  glide.to('content'); wait(GLIDE_MAX_MS)
  assert.deepEqual(state.starts, ['row', 'content'])
})

test('a finger on the list ends it, and nothing scrolls afterwards', (t) => {
  t.after(() => mock.timers.reset())
  const { state, glide, wait } = setup()
  glide.to('row'); glide.to('content'); glide.stop(); wait(2000); glide.still()
  assert.deepEqual(state.starts, ['row'])
})

test('from far up, the time to draw the rows on the way does not count', (t) => {
  t.after(() => mock.timers.reset())
  const { state, glide, wait } = setup(9000)
  glide.to('arrow'); wait(500); glide.under(); glide.to('row'); wait(200)
  assert.deepEqual(state.starts, ['arrow'], 'not cut short')
  wait(100); state.left = 0; glide.still()
  assert.deepEqual(state.starts, ['arrow'])
})

test('already at the newest message: the next request is not held up', (t) => {
  t.after(() => mock.timers.reset())
  const { state, glide } = setup(0)
  glide.to('stick'); state.left = 66; glide.to('row')
  assert.deepEqual(state.starts, ['stick', 'row'])
})

test('a status row without words takes no room, so it can come and go under an answer', () => {
  assert.equal(gapBetween({ kind: 'assistant' }, { kind: 'status', quiet: true }), 0)
  assert.ok(gapBetween({ kind: 'user' }, { kind: 'status' }) > 0)
})

test('Thinking shows with the message just sent, and not for an old one that never went out', () => {
  const now = 1_000_000
  const mine = { id: 'u', kind: 'user', text: 'hi', pending: true, ts: now / 1000 - 0.5 }
  assert.equal(justSent([mine], now), true)
  assert.equal(justSent([{ ...mine, pending: false }], now), false)
  assert.equal(justSent([{ ...mine, ts: now / 1000 - 60 }], now), false)
  assert.equal(justSent([mine, { id: 'a', kind: 'assistant', text: 'ok', ts: now / 1000 }], now), false)
})

test('rows got taller on the way: it goes on to the end by itself, and gives up after two more tries', () => {
  // The arrow stopped 427 points short of the newest message and stayed there (self-test on the iPhone, 30 Dec 2026).
  let t = 0, left = 25000, starts = 0
  const glide = createGlide({ left: () => left, start: () => { starts++ }, now: () => t })
  glide.to('arrow')
  t = 320; left = 427; glide.still()
  assert.equal(starts, 2)
  t = 640; left = 0; glide.still()
  assert.equal(starts, 2)
  assert.equal(glide.moving(), false)
  // An end that can't be reached is not tried for ever.
  left = 50; glide.to('arrow')
  for (let i = 0; i < 6; i++) { t += 320; glide.still() }
  assert.equal(starts, 5)
  assert.equal(glide.moving(), false)
})

test('a finger ends it, also when the end was not reached', () => {
  let t = 0, starts = 0
  const glide = createGlide({ left: () => 427, start: () => { starts++ }, now: () => t })
  glide.to('arrow'); glide.stop()
  t = 320; glide.still()
  assert.equal(starts, 1)
})
