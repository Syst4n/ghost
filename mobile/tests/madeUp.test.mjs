import test from 'node:test'
import assert from 'node:assert/strict'
import { added, taken, without } from '../src/lib/madeUp.ts'

const chat = { items: [{ id: 'a' }], status: 'idle' }

test('only the rows the test put in go away; a real message that came meanwhile stays', () => {
  const made = new Set(added(chat.items, [{ id: 'a' }, { id: 'made' }]))
  assert.deepEqual(without([{ id: 'older' }, { id: 'a' }, { id: 'made' }, { id: 'real' }], made).map((r) => r.id), ['older', 'a', 'real'])
})
test('a real message, a real turn or a reload counts as taken', () => {
  assert.equal(taken(chat, chat), false)
  assert.equal(taken(chat, { ...chat, activity: 'x' }), false)
  assert.equal(taken(chat, { ...chat, items: [...chat.items, { id: 'real' }] }), true)
  assert.equal(taken(chat, { ...chat, status: 'thinking' }), true)
  assert.equal(taken(chat, undefined), true)
})
