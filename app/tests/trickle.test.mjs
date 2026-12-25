import assert from 'node:assert/strict'
import { test } from 'node:test'
import { trickle } from '../src/lib/startup.ts'

const tick = () => new Promise((done) => setTimeout(done, 1))

test('background loads wait for the open chat, run three at a time in order, and each key once (KHA-159)', async () => {
  let open
  const started = []
  const finish = []
  const add = trickle((key) => { started.push(key); return new Promise((done, fail) => finish.push(key === 'b' ? fail : done)) }, () => new Promise((done) => { open = done }))
  add(['a', 'b', 'c', 'd', 'e'])
  add(['a', 'e'])
  await tick()
  assert.deepEqual(started, [])
  open()
  await tick()
  assert.deepEqual(started, ['a', 'b', 'c'])
  finish[1](new Error('one failed'))
  await tick()
  assert.deepEqual(started, ['a', 'b', 'c', 'd'])
  for (const done of finish) done()
  await tick()
  for (const done of finish) done()
  await tick()
  assert.deepEqual(started, ['a', 'b', 'c', 'd', 'e'])
  add(['f'])
  await tick()
  open()
  await tick()
  assert.equal(started.at(-1), 'f')
})
