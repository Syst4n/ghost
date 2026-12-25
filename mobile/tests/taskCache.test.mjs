import test from 'node:test'
import assert from 'node:assert/strict'
import { keepSame, keyedCache, sameList, throttled } from '../src/lib/taskCache.ts'

test('makes a value again only when one of its inputs changed', () => {
  const cache = keyedCache()
  let made = 0
  const chat = {}
  const get = (c) => cache.get('a', [c, 0], () => ({ n: ++made }))
  assert.equal(get(chat), get(chat))
  assert.equal(made, 1)
  get({})
  assert.equal(made, 2)
})

test('does not keep a value that changes with time alone, and forgets pruned keys', () => {
  const cache = keyedCache()
  let made = 0
  const get = (key, keep) => cache.get(key, [], () => ++made, keep)
  get('w', () => false); get('w', () => false)
  assert.equal(made, 2)
  get('x'); cache.prune(new Set(['y'])); get('x')
  assert.equal(made, 4)
})

test('a list where nothing changed stays the same list', () => {
  const a = {}, b = {}
  const list = [a, b]
  assert.equal(sameList(list, [a, b]), list)
  assert.notEqual(sameList(list, [b, a]), list)
  assert.notEqual(sameList(list, [a]), list)
})

test('bots re-sent by the PC keep their object unless they changed', () => {
  const before = [{ id: 'a', n: 1 }, { id: 'b', n: 1 }]
  const byId = (x) => x.id
  assert.equal(keepSame(before, structuredClone(before), byId), before)
  const after = keepSame(before, [{ id: 'a', n: 1 }, { id: 'b', n: 2 }], byId)
  assert.equal(after[0], before[0])
  assert.deepEqual(after[1], { id: 'b', n: 2 })
})

test('many calls at once run once now and once at the end', async () => {
  let runs = 0
  const soon = throttled(() => { runs++ }, 60)
  soon(); soon()
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(runs, 1)
  soon(); soon(); soon()
  await new Promise((r) => setTimeout(r, 120))
  assert.equal(runs, 2)
})
