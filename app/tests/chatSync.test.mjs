// KHA-90: a bot's chat and its threads stay in step: events find their chat by live or stored id, and a reload
// asked during a load runs again after it.
import assert from 'node:assert/strict'
import { test } from 'node:test'

const { eventChatKey, singleLoads } = await import('../src/lib/chatSync.ts')

test('an event finds a thread by its stored id before the thread is loaded here', () => {
  const key = eventChatKey('mira', { live: 'live-9', stored: 's-1' }, {}, [{ id: 't1', sessionId: 's-1' }])
  assert.equal(key, 'mira~t1')
})

test('an event finds a thread by its live id when it is the stored one', () => {
  assert.equal(eventChatKey('mira', { live: 's-1' }, {}, [{ id: 't1', sessionId: 's-1' }]), 'mira~t1')
})

test("a loaded thread whose live id changed is still found through the chat's ids", () => {
  const chats = { 'mira~t2': { sessionId: 'live-2', storedId: 's-2' } }
  assert.equal(eventChatKey('mira', { live: 'live-2' }, chats, []), 'mira~t2')
})

test("the bot's own chat by live or stored id, and nothing for another session", () => {
  const chats = { mira: { sessionId: 'live-0', storedId: 's-0' } }
  assert.equal(eventChatKey('mira', { live: 'live-0' }, chats, []), 'mira')
  assert.equal(eventChatKey('mira', { live: 'other', stored: 's-0' }, chats, []), 'mira')
  assert.equal(eventChatKey('mira', { live: 'routine' }, chats, []), undefined)
  assert.equal(eventChatKey('mira', {}, chats, []), undefined)
})

test("another bot's thread with a longer name is not matched", () => {
  const chats = { 'mirab~t3': { sessionId: 'x' } }
  assert.equal(eventChatKey('mira', { live: 'x' }, chats, []), undefined)
})

test('a reload asked during a load runs once more after it', async () => {
  const calls = []
  let release
  const load = singleLoads((key, refresh) => {
    calls.push([key, refresh])
    return calls.length === 1 ? new Promise((r) => { release = r }) : Promise.resolve()
  })
  const first = load('mira')
  load('mira', true)
  load('mira', true)
  load('mira')
  release()
  await first
  await new Promise((r) => setTimeout(r, 0))
  assert.deepEqual(calls, [['mira', false], ['mira', true]])
})

test('a plain open during a load joins it without a second load', async () => {
  let n = 0
  const load = singleLoads(async () => { n += 1 })
  await Promise.all([load('a'), load('a')])
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(n, 1)
})
