import test from 'node:test'
import assert from 'node:assert/strict'
import { isDark, isPale } from '../src/lib/avatarShapes.ts'

// KHA-159: your message to a black bot was black on black on the iPhone.
test('only really dark bubbles get white text', () => {
  for (const dark of ['#161616', '#000000', '#1B263B']) assert.equal(isDark(dark), true, dark)
  for (const color of ['#59A96A', '#F2B134', '#E4572E', '#2E86AB', '#9B5DE5', '#905AFB']) assert.equal(isDark(color), false, color)
})

test('a pale bot, drawn black in light mode, is still recognised as pale', () => {
  assert.equal(isPale('#F4F1EA'), true)
  assert.equal(isDark('#F4F1EA'), false)
})
