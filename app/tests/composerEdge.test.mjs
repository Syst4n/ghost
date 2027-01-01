import assert from 'node:assert/strict'
import { test } from 'node:test'
import { composerContour, composerEdge } from '../../mobile/src/lib/composerEdge.ts'

test('the opaque area begins exactly below the field through keyboard travel', () => {
  for (const inset of [0, 8, 21, 34]) {
    for (const lift of [0, 50, 62]) {
      const { backdrop, paddingBottom } = composerEdge(inset, lift)
      for (const translation of [0, -125, -280]) {
        const containerBottom = 844 - lift + translation
        const fieldBottom = containerBottom - paddingBottom
        const maskBottom = containerBottom - backdrop.bottom
        assert.equal(maskBottom - backdrop.height, fieldBottom)
        assert.equal(maskBottom, 844 + translation)
      }
    }
  }
})

test('the background follows both lower corners without covering the glass', () => {
  const base = composerContour(402, 16, 25, 84)
  assert.equal(base.height, 109)
  assert.equal(base.path, 'M 0 0 H 16 A 25 25 0 0 0 41 25 H 361 A 25 25 0 0 0 386 0 H 402 V 109 H 0 Z')
  const reply = composerContour(390, 16, 28, 84)
  assert.equal(reply.height, 112)
  assert.match(reply.path, /44 28 H 346 A 28 28 0 0 0 374 0/)
})
