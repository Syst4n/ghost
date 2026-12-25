import test from 'node:test'
import assert from 'node:assert/strict'
import { isStall, isTap, tapToScreen } from '../src/lib/perfRules.ts'

test('writes down a freeze, not a short wait or the time the app was away', () => {
  assert.equal(isStall(149), false)
  assert.equal(isStall(150), true)
  assert.equal(isStall(60_000), false)
})

test('a finger that moved is not a tap', () => {
  const start = { x: 100, y: 100, down: 0, up: 0 }
  assert.equal(isTap(start, 104, 97), true)
  assert.equal(isTap(start, 100, 130), false)
})

test('counts from the finger lifting, and leaves out a screen the tap did not open', () => {
  assert.equal(tapToScreen({ x: 0, y: 0, down: 1000, up: 1080 }, 1200.4), 120)
  assert.equal(tapToScreen({ x: 0, y: 0, down: 1000, up: 0 }, 1050), 50)
  assert.equal(tapToScreen({ x: 0, y: 0, down: 1000, up: 1080 }, 9000), null)
})
