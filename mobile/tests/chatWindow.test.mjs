import assert from 'node:assert/strict'
import test from 'node:test'
import { keptStart, olderStart } from '../src/lib/workRows.ts'

const say = (id, text = 'x') => ({ id, kind: 'assistant', text })
const steps = (id, ...tools) => ({ id, kind: 'tools', tools: tools.map((t) => ({ id: t, kind: 'tool' })) })

test('older messages above: the chat still starts at the same message', () => {
  const shown = [say('b'), say('c')]
  assert.equal(keptStart([say('x'), say('a'), say('b'), say('c')], 'b', shown), 2)
})

test('the first row was steps that joined the ones before them: the chat starts at the joined row', () => {
  const shown = [steps('gt3', 't3', 't4'), say('c')]
  assert.equal(keptStart([say('x'), steps('gt1', 't1', 't2', 't3', 't4'), say('c')], 'gt3', shown), 1)
})

test('the first row is gone (a time line, a deleted message): the next one still there', () => {
  const shown = [say('time'), say('b'), say('c')]
  assert.equal(keptStart([say('a'), say('b'), say('c')], 'time', shown), 1)
})

test('another chat: nothing to keep', () => {
  assert.equal(keptStart([say('a')], 'z', [say('z')]), -1)
})

test('one go adds about four screens of older messages, and always at least one', () => {
  const rows = Array.from({ length: 200 }, (_, i) => say(`m${i}`, 'a line'))
  const from = olderStart(rows, 150, 800)
  assert.ok(150 - from > 80 && 150 - from < 110, `${150 - from} rows`)
  assert.equal(olderStart(rows, 1, 800), 0)
  assert.equal(olderStart(rows, 0, 800), 0)
})
