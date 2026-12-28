import { sharedBots, pendingRoute, pickGroup, isInboxId, MAX_SHARED_BOTS } from '../src/lib/sharedBots.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const paths = { pebble: 'M1 1Z', disc: 'M2 2Z' }
const tilts = { pebble: -10 }
const bot = (over) => ({ profile: 'p', name: 'P', role: '', color: '#905AFB', shape: 'pebble', avatar: null, hidden: false, featured: false, order: 0, ...over })

test('hidden bots stay out of the widget list', () => {
  const list = sharedBots([bot({ profile: 'a' }), bot({ profile: 'b', hidden: true })], paths, tilts)
  assert.deepEqual(list.map((b) => b.profile), ['a'])
})

test('featured bots come first, then list order', () => {
  const list = sharedBots([bot({ profile: 'c', order: 2 }), bot({ profile: 'a', order: 1 }), bot({ profile: 'f', order: 9, featured: true })], paths, tilts)
  assert.deepEqual(list.map((b) => b.profile), ['f', 'a', 'c'])
})

test('each bot carries its outline and tilt, an unknown shape gets the pebble outline, untilted like the app draws it', () => {
  const [disc, odd] = sharedBots([bot({ profile: 'd', shape: 'disc', order: 0 }), bot({ profile: 'o', shape: 'nope', order: 1 })], paths, tilts)
  assert.equal(disc.path, 'M2 2Z')
  assert.equal(disc.tilt, 0)
  assert.equal(odd.path, 'M1 1Z')
  assert.equal(odd.tilt, 0)
})

test('a bot with a photo is marked so the widget loads it', () => {
  const [b] = sharedBots([bot({ avatar: '/api/avatar/p' })], paths, tilts)
  assert.equal(b.photo, true)
})

test('the list is capped', () => {
  const many = Array.from({ length: MAX_SHARED_BOTS + 5 }, (_, i) => bot({ profile: `b${i}`, order: i }))
  assert.equal(sharedBots(many, paths, tilts).length, MAX_SHARED_BOTS)
})

const link = (url, at) => JSON.stringify({ url, at })

test('a fresh Siri link becomes an app route', () => {
  assert.equal(pendingRoute(link('groovebot://ask?profile=a&text=hi&id=x1', 100), 110, 120, new Set()), '/ask?profile=a&text=hi&id=x1')
})

test('a stale, foreign, broken or already-run link is ignored', () => {
  assert.equal(pendingRoute(link('groovebot://ask?profile=a&id=x1', 100), 500, 120, new Set()), null)
  assert.equal(pendingRoute(link('https://evil.example/ask?x=1', 100), 100, 120, new Set()), null)
  assert.equal(pendingRoute('not json', 100, 120, new Set()), null)
  assert.equal(pendingRoute(link('groovebot://ask?profile=a&id=x1', 100), 100, 120, new Set(['x1'])), null)
})

test('inbox ids are plain names, never paths', () => {
  assert.equal(isInboxId('3f2a9c1e-0b7d-4c55-9a1e-2b6f0d9e7a11'), true)
  assert.equal(isInboxId('../secrets'), false)
  assert.equal(isInboxId('a/b/c/d/e'), false)
})

test('the App Group is the one the build was signed with, not the PC config that came with an update', () => {
  assert.equal(pickGroup('group.ai.groove.bot.native', ['group.ai.ghostbot.yourname']), 'group.ai.ghostbot.yourname')
  assert.equal(pickGroup('group.a', ['group.b', 'group.a']), 'group.a')
  assert.equal(pickGroup('group.a', []), 'group.a')
})

test('a missing name or color never reaches the strict Swift reader', () => {
  const [b] = sharedBots([bot({ name: null, color: null })], paths, tilts)
  assert.equal(b.name, 'p')
  assert.match(b.color, /^#/)
})
