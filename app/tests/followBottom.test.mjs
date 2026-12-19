import assert from 'node:assert/strict'
import { test } from 'node:test'

const { followsBottom, STICK_GAP } = await import('../src/lib/followBottom.ts')

test('a chat at the newest message keeps following it', () => {
  assert.equal(followsBottom(true, 1000, 1000, 0), true)
  assert.equal(followsBottom(false, 900, 1000, STICK_GAP - 1), true)
})

test('content that grew under our own scroll does not let go (KHA-125)', () => {
  // We scrolled to the bottom, then a reply landed before the scroll event ran: the gap is big but nobody scrolled up.
  assert.equal(followsBottom(true, 1000, 1000, 300), true)
  assert.equal(followsBottom(true, 700, 1000, 300), true)
})

test('only the reader scrolling up lets go, and it stays let go until back at the bottom', () => {
  assert.equal(followsBottom(true, 1000, 940, 120), false)
  assert.equal(followsBottom(false, 940, 980, 100), false)
  assert.equal(followsBottom(false, 980, 1040, 20), true)
})
