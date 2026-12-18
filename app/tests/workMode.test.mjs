import { isWorking, modeOfTool, workMode, MODE_WORD } from '../src/lib/workMode.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const tool = (name, status = 'running') => ({ kind: 'tool', name, status })
const user = { kind: 'user' }

test('an idle chat has no mode', () => {
  assert.equal(workMode(undefined), null)
  assert.equal(workMode({ status: 'idle', items: [tool('browser_navigate')] }), null)
  assert.equal(isWorking({ status: 'opening' }), false)
})

test('sending or thinking with no step running is thinking', () => {
  assert.equal(workMode({ status: 'sending', items: [user] }), 'thinking')
  assert.equal(workMode({ status: 'thinking', items: [user, tool('web_search', 'done')] }), 'thinking')
})

test('writing the answer is typing', () => {
  assert.equal(workMode({ status: 'streaming', items: [user] }), 'typing')
})

test('a running step says what kind of work it is', () => {
  assert.equal(workMode({ status: 'thinking', items: [user, tool('browser_click')] }), 'browsing')
  assert.equal(workMode({ status: 'thinking', items: [user, tool('web_search')] }), 'browsing')
  assert.equal(workMode({ status: 'thinking', items: [user, tool('message_agent')] }), 'asking')
  assert.equal(workMode({ status: 'thinking', items: [user, tool('terminal')] }), 'working')
  assert.equal(workMode({ status: 'thinking', items: [user, { kind: 'computer', status: 'working' }] }), 'working')
})

test('a step from before the last message does not count', () => {
  assert.equal(workMode({ status: 'thinking', items: [tool('browser_click'), user] }), 'thinking')
})

test('tool names map to kinds', () => {
  assert.equal(modeOfTool('delegate_task'), 'asking')
  assert.equal(modeOfTool('web_extract'), 'browsing')
  assert.equal(modeOfTool('memory'), 'working')
})

test('every mode has one short word', () => {
  for (const word of Object.values(MODE_WORD)) assert.ok(word.length <= 10)
})

test('an open question or approval card is asking you, even when the turn has ended', () => {
  const card = { kind: 'approval', status: 'open' }
  assert.equal(workMode({ status: 'idle', items: [user, card] }), 'question')
  assert.equal(workMode({ status: 'thinking', items: [user, card, tool('browser_click')] }), 'question')
  assert.equal(workMode({ status: 'idle', items: [user, { kind: 'approval', status: 'answered' }] }), null)
  assert.equal(workMode({ status: 'thinking', items: [user, tool('clarify')] }), 'question')
})

test('a wait on another bot is waiting', () => {
  assert.equal(workMode({ status: 'thinking', activity: 'Waiting for the GPU (Connor is answering)', items: [user] }), 'waiting')
})
