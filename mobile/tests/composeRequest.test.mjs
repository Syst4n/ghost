import { requestCompose, takeCompose, onCompose, isComposeMode } from '../src/lib/composeRequest.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

test('a widget request waits for that bot and is taken once', () => {
  requestCompose('tempo', 'voice', 1000)
  assert.equal(takeCompose('ghost', 1000), null)
  assert.equal(takeCompose('tempo', 1500), 'voice')
  assert.equal(takeCompose('tempo', 1600), null)
})

test('an old request is dropped', () => {
  requestCompose('tempo', 'camera', 1000)
  assert.equal(takeCompose('tempo', 1000 + 60_000), null)
})

test('the open chat hears a new request', () => {
  const heard = []
  const stop = onCompose((profile) => heard.push(profile))
  requestCompose('ghost', 'type', 1)
  stop()
  requestCompose('ghost', 'type', 2)
  assert.deepEqual(heard, ['ghost'])
})

test('only known actions are accepted from a link', () => {
  assert.equal(isComposeMode('photo'), true)
  assert.equal(isComposeMode('delete-everything'), false)
  assert.equal(isComposeMode(undefined), false)
})
