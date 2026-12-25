import test from 'node:test'
import assert from 'node:assert/strict'
import { steady } from '../src/lib/steady.ts'

test('a steady function stays the same and runs the newest version with its arguments', () => {
  const seen = []
  let calls = { say: (word) => seen.push(`old ${word}`) }
  const made = steady(() => calls)
  const first = made.say
  first('a')
  calls = { say: (word) => seen.push(`new ${word}`) }
  first('b')
  assert.equal(made.say, first)
  assert.deepEqual(seen, ['old a', 'new b'])
})
