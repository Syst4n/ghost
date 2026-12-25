// KHA-155: the browsing ring follows the bot's shape and never touches it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PATHS, TILT } from '../../app/src/lib/avatarShapes.ts'
import { RING_POINTS, outline, ringFor } from '../src/lib/ring.ts'
import { gapBetween } from '../src/lib/workRows.ts'

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

for (const [name, path] of Object.entries(PATHS)) test(`${name}: the ring keeps its gap all the way round and the light runs evenly`, () => {
  const body = outline(path)
  assert.ok(body.length > 8 && body.every(([x, y]) => x > -5 && x < 105 && y > -5 && y < 105), 'the outline is read right')
  const ring = ringFor(path, 0, 6)
  assert.equal(ring.length, RING_POINTS)
  for (const p of ring) assert.ok(Math.min(...body.map((b) => dist(p, b))) > 5.5)
  const steps = ring.map((p, i) => dist(p, ring[(i + 1) % ring.length]))
  assert.ok(Math.max(...steps) < 1.25 * (steps.reduce((a, b) => a + b) / steps.length))
  assert.ok(ringFor(path, TILT[name] ?? 0, 13).every(([x, y]) => x > -24 && x < 124 && y > -24 && y < 124), 'fits its drawing')
})

test('a photo gets a round ring', () => {
  assert.ok(ringFor(null, 0, 6).every((p) => Math.abs(dist(p, [50, 50]) - 56) < 0.01))
})

test('a question stands clear of the answer before it', () => {
  const k = (kind) => ({ kind })
  assert.ok(gapBetween(k('assistant'), k('user')) > gapBetween(k('user'), k('assistant')))
  assert.ok(gapBetween(k('user'), k('assistant')) > gapBetween(k('tools'), k('assistant')))
})
