// KHA-55: the startup snapshot (src/lib/startupCache.ts) that shows Home at once after an install or update.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

// The shared chat code (app/src/lib/chat.ts) imports its neighbours without the .ts ending, as the bundlers allow.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.startsWith('.') || /\.[a-z]+$/i.test(specifier)) throw error
      return next(specifier + '.ts', context)
    }
  },
})

const { reconcile } = await import('../../app/src/lib/chat.ts')
const {
  STARTUP_CACHE_KEY, CACHED_ITEMS, buildSnapshot, createStartupCache, fitSnapshot, hydrateChats, parseSnapshot, replaceCached,
  slimItem, slimItems, snapshotKeys,
} = await import('../src/lib/startupCache.ts')

const bot = (profile, over = {}) => ({ profile, name: profile, role: '', section: null, featured: false, hidden: false, color: '#905AFB',
  shape: 'pebble', order: 0, avatar: null, description: '', model: { provider: '', model: '' }, models: {}, preview: null, lastActive: null, ...over })
const emptyChat = (profile) => ({ profile, loaded: false, status: 'idle', items: [], thinking: false, deliveries: {} })
const user = (id, text, over = {}) => ({ id, kind: 'user', text, ts: 100, ...over })
const reply = (id, text, over = {}) => ({ id, kind: 'assistant', text, ts: 101, ...over })
const memoryStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => { data.set(key, value) },
    removeItem: async (key) => { data.delete(key) },
  }
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('a message still waiting to go out, an open question and a live bubble with no text are not kept', () => {
  assert.equal(slimItem(user('u1', 'hi', { pending: true })), null)
  assert.equal(slimItem({ id: 'q', kind: 'approval', ask: 'approval', promptId: 'p', title: 't', detail: '', choices: ['ok'], status: 'open' }), null)
  assert.equal(slimItem(reply('a', '', { streaming: true })), null)
  assert.ok(slimItem({ id: 'q', kind: 'approval', ask: 'approval', promptId: 'p', title: 't', detail: '', choices: ['ok'], status: 'allowed' }))
})

test('what only made sense while the app ran is cleared: live, steering, waiting and running marks', () => {
  assert.equal(slimItem(reply('a', 'half an answer', { streaming: true })).streaming, undefined)
  const steered = slimItem(user('u', 'faster', { steered: true, steerSent: true }))
  assert.equal(steered.steered, undefined)
  assert.equal(steered.steerSent, undefined)
  assert.equal(slimItem({ id: 'i', kind: 'incoming', from: 'b', text: 'hey', waiting: true }).waiting, undefined)
  const tool = slimItem({ id: 't', kind: 'tool', callId: 'c', name: 'web', status: 'running', args: { q: 'x' }, result: 'big' })
  assert.equal(tool.status, 'done')
  assert.equal(tool.args, undefined)
  assert.equal(tool.result, undefined)
  assert.equal(slimItem({ id: 'c', kind: 'computer', callId: 'c', name: 'pc', status: 'control', description: '' }).status, 'done')
})

test('inline pictures and files (data: and blob:) are dropped, ones on the PC are kept', () => {
  const slim = slimItem(user('u', 'look', {
    images: ['data:image/png;base64,AAAA', '/api/upload/a.png'],
    attachments: [{ id: '1', name: 'a', mime: 'image/png', size: 1, url: 'blob:abc' }, { id: '2', name: 'b', mime: 'text/plain', size: 1, url: '/api/upload/b' }],
  }))
  assert.deepEqual(slim.images, ['/api/upload/a.png'])
  assert.deepEqual(slim.attachments.map((a) => a.id), ['2'])
  assert.equal(slimItem(user('u', 'x', { images: ['data:image/png;base64,AA'] })).images, undefined)
  assert.equal(slimItem(reply('a', 'here', { image: 'data:image/png;base64,AA' })).image, undefined)
  assert.equal(slimItem(reply('a', 'here', { image: '/api/upload/x.png' })).image, '/api/upload/x.png')
})

test('only the newest messages of a chat are kept', () => {
  const items = Array.from({ length: CACHED_ITEMS + 25 }, (_, i) => reply(`a${i}`, `answer ${i}`))
  const kept = slimItems(items)
  assert.equal(kept.length, CACHED_ITEMS)
  assert.equal(kept.at(-1).id, `a${CACHED_ITEMS + 24}`)
})

test("Home's chat and the chat open last are kept, once each", () => {
  assert.deepEqual(snapshotKeys('mira', 'sam~t1'), ['mira', 'sam~t1'])
  assert.deepEqual(snapshotKeys('mira', 'mira'), ['mira'])
  assert.deepEqual(snapshotKeys(undefined, ''), [])
})

test('a chat the PC has not loaded yet keeps the copy from the last start instead of emptying it', () => {
  const previous = { v: 1, at: 0, bots: [], sections: [], userName: '', lastOpen: '', chats: { mira: [reply('old', 'from last time')] } }
  const snap = buildSnapshot({
    bots: [bot('mira')], sections: ['Work'], userName: 'Owner', lastOpen: 'sam', keys: ['mira', 'sam'], previous, now: 5,
    chats: { mira: { ...emptyChat('mira'), items: [reply('old', 'from last time')] }, sam: { ...emptyChat('sam'), loaded: true, items: [reply('s1', 'fresh')] } },
  })
  assert.deepEqual(snap.chats.mira.map((i) => i.id), ['old'])
  assert.deepEqual(snap.chats.sam.map((i) => i.id), ['s1'])
  assert.equal(snap.at, 5)
  assert.equal(snap.userName, 'Owner')
})

test('a large snapshot keeps fewer messages, then none', () => {
  const long = 'x'.repeat(5000)
  const snap = { v: 1, at: 0, bots: [bot('a')], sections: [], userName: '', lastOpen: '', chats: { a: Array.from({ length: 40 }, (_, i) => reply(`a${i}`, long)) } }
  assert.equal(fitSnapshot(snap, 100_000).chats.a.length, 10)
  assert.deepEqual(fitSnapshot(snap, 10_000).chats, {})
  assert.equal(fitSnapshot(snap, 1_000_000).chats.a.length, 40)
})

test('an unreadable or older snapshot reads as none', () => {
  assert.equal(parseSnapshot(null), null)
  assert.equal(parseSnapshot('{nope'), null)
  assert.equal(parseSnapshot(JSON.stringify({ v: 0, bots: [], sections: [], chats: {} })), null)
  assert.equal(parseSnapshot(JSON.stringify({ v: 1, bots: 'x', sections: [], chats: {} })), null)
  const ok = parseSnapshot(JSON.stringify({ v: 1, at: 3, bots: [bot('a'), { nope: 1 }], sections: ['S', 4], userName: 'O', lastOpen: 'a',
    chats: { a: [reply('r', 'hi'), { broken: true }], b: 'x' } }))
  assert.deepEqual(ok.bots.map((b) => b.profile), ['a'])
  assert.deepEqual(ok.sections, ['S'])
  assert.deepEqual(Object.keys(ok.chats), ['a'])
  assert.equal(ok.chats.a.length, 1)
})

test('cached chats go in as not loaded and idle; a chat the PC already filled is left alone', () => {
  const snapshot = { v: 1, at: 0, bots: [], sections: [], userName: '', lastOpen: '', chats: { mira: [reply('c1', 'cached')], sam: [reply('c2', 'cached')] } }
  const current = { sam: { ...emptyChat('sam'), loaded: true, items: [reply('f1', 'fresh')] } }
  const { chats, cached } = hydrateChats(current, snapshot, emptyChat)
  assert.equal(chats.mira.loaded, false)
  assert.equal(chats.mira.status, 'idle')
  assert.deepEqual(chats.mira.items.map((i) => i.id), ['c1'])
  assert.equal(chats.sam, current.sam)
  assert.deepEqual(Object.keys(cached), ['mira'])
  assert.ok(cached.mira.has('c1'))
  assert.equal(current.mira, undefined, 'the store state passed in is not changed')
})

test("the PC's messages replace the cached copy: no doubled bubbles, nothing stale left over, ids kept for what matches", () => {
  const now = Date.now() / 1000
  // A message sent a moment before the app closed: shared reconcile would keep such a recent message on screen.
  const cached = [user('c-u1', 'hello', { ts: now - 30 }), reply('c-a1', 'hi there', { ts: now - 29 }), user('c-u2', 'gone on the PC', { ts: now - 20 })]
  const fresh = [user('f-u1', 'hello', { ts: now - 30 }), reply('f-a1', 'hi there', { ts: now - 29 }), reply('f-a2', 'something new', { ts: now - 10 })]
  const merged = replaceCached(cached, new Set(cached.map((i) => i.id)), fresh, reconcile)
  assert.deepEqual(merged.map((i) => i.text), ['hello', 'hi there', 'something new'])
  assert.deepEqual(merged.map((i) => i.id), ['c-u1', 'c-a1', 'f-a2'])
})

test('an unchanged question and answer both survive repeated startup restores', () => {
  const fresh = [user('u', 'same question'), reply('a', 'same answer')]
  let cached = structuredClone(fresh)
  for (let i = 0; i < 3; i++) {
    cached = replaceCached(cached, new Set(cached.map(row => row.id)), fresh, reconcile)
    assert.deepEqual(cached, fresh)
  }
})

test('a message sent while the copy was on screen stays until the PC has it', () => {
  const cached = [reply('c-a1', 'earlier answer', { ts: 50 })]
  const sent = user('u-new', 'are you there?', { pending: true, ts: Date.now() / 1000 })
  const fresh = [reply('f-a1', 'earlier answer', { ts: 50 })]
  const merged = replaceCached([...cached, sent], new Set(['c-a1']), fresh, reconcile)
  assert.deepEqual(merged.map((i) => i.id), ['c-a1', 'u-new'])
})

test('saves wait, the latest one wins, and an unchanged copy is not written again', async () => {
  const storage = memoryStorage()
  let writes = 0
  const counting = { ...storage, setItem: async (k, v) => { writes += 1; await storage.setItem(k, v) } }
  const cache = createStartupCache(counting, 10)
  const snap = (name, at = 1) => ({ v: 1, at, bots: [bot('a')], sections: [], userName: name, lastOpen: '', chats: {} })
  cache.schedule(() => snap('first'))
  cache.schedule(() => snap('second'))
  assert.equal(storage.data.size, 0)
  await wait(30)
  assert.equal(writes, 1)
  assert.equal(JSON.parse(storage.data.get(STARTUP_CACHE_KEY)).userName, 'second')
  cache.schedule(() => snap('second', 99))
  await wait(30)
  assert.equal(writes, 1, 'only the time changed')
  cache.schedule(() => null)
  await wait(30)
  assert.equal(writes, 1, 'nothing worth keeping (demo mode)')
})

test('a saved snapshot reads back, and forgetting it drops a save still waiting', async () => {
  const storage = memoryStorage()
  const cache = createStartupCache(storage, 10)
  cache.schedule(() => ({ v: 1, at: 1, bots: [bot('a')], sections: [], userName: '', lastOpen: 'a', chats: { a: [reply('r', 'hi')] } }))
  await wait(30)
  const again = createStartupCache(storage, 10)
  const read = await again.read()
  assert.equal(read.lastOpen, 'a')
  assert.equal(again.last, read)
  again.schedule(() => ({ v: 1, at: 2, bots: [bot('b')], sections: [], userName: '', lastOpen: '', chats: {} }))
  await again.clear()
  await wait(30)
  assert.equal(storage.data.size, 0)
  assert.equal(again.last, null)
  assert.equal(await again.read(), null)
})

test('storage that fails is not fatal: the app just starts without a snapshot', async () => {
  const warn = console.warn
  console.warn = () => {}
  try {
    const broken = { getItem: async () => { throw new Error('disk') }, setItem: async () => { throw new Error('disk') }, removeItem: async () => { throw new Error('disk') } }
    const cache = createStartupCache(broken, 5)
    assert.equal(await cache.read(), null)
    cache.schedule(() => ({ v: 1, at: 1, bots: [bot('a')], sections: [], userName: '', lastOpen: '', chats: {} }))
    await wait(20)
    await cache.clear()
  } finally {
    console.warn = warn
  }
})
