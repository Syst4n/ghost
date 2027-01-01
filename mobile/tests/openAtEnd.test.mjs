import test from 'node:test'
import assert from 'node:assert/strict'
import { standsAtEnd } from '../src/lib/workRows.ts'

const phone = { room: 92.3, window: 956, inset: 92.3, screen: 956 }

test('rows not measured yet: the chat does not count as standing at its end', () => {
  // Version 5 took height 0 for a short chat, showed it empty and then raced down (Owner, 30 Dec 2026).
  assert.equal(standsAtEnd({ ...phone, content: 0, y: 0, screen: 0 }), false)
  assert.equal(standsAtEnd({ ...phone, content: 0, y: 0 }), false)
})

test('a short chat has nothing to scroll', () => {
  assert.equal(standsAtEnd({ ...phone, content: 300, y: 0, screen: 0 }), true)
})

test('a long chat counts only once iOS says it is at the end', () => {
  assert.equal(standsAtEnd({ ...phone, content: 41633.7, y: 0, screen: 0 }), false)
  assert.equal(standsAtEnd({ ...phone, content: 41633.7, y: 40015 }), false)
  assert.equal(standsAtEnd({ ...phone, content: 41633.7, y: 40770 }), true)
})
