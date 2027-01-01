import test from 'node:test'
import assert from 'node:assert/strict'
import { latestOnly } from '../src/lib/latestOnly.ts'

test('one run at a time, then once more with the newest value', async () => {
  const seen = []
  let running = 0
  let most = 0
  const run = latestOnly(async (value) => {
    most = Math.max(most, ++running)
    await new Promise((r) => setTimeout(r, 5))
    seen.push(value)
    running--
  })
  await Promise.all([run(1), run(2), run(3)])
  assert.deepEqual(seen, [1, 3])
  assert.equal(most, 1)
})

test('a failed run does not stop the next one', async () => {
  const seen = []
  const run = latestOnly(async (value) => { if (value === 1) throw new Error('x'); seen.push(value) })
  await run(1)
  await run(2)
  assert.deepEqual(seen, [2])
})
