// KHA-85: small talk ("I'm good, how are you?") is not a question that waits for Owner.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isSmallTalk, questionsIn, taskOf } from '../src/lib/tasks.ts'

const chat = (items) => ({ profile: 'dana~t1', loaded: true, status: 'idle', items, thinking: false, deliveries: {} })

test('a friendly "how are you?" back is answered, not waiting', () => {
  const task = taskOf(chat([
    { id: 'u1', kind: 'user', text: 'Hey, how are you?', ts: 1 },
    { id: 'a1', kind: 'assistant', text: "I'm good, thanks! How are you?", ts: 2 },
  ]), 0, true)
  assert.equal(task.state, 'answered')
  assert.deepEqual(task.questions, [])
})

test('small talk is recognised', () => {
  for (const q of ['How are you?', 'And you?', 'How about you?', "How's your day going?", 'Anything else I can help with?',
    'What else can I do for you?', 'How can I help today?', "What's up?", 'Is there anything else you need?']) {
    assert.ok(isSmallTalk(q), q)
  }
})

test('real questions still wait for Owner', () => {
  assert.equal(questionsIn('Sure. Where would you be flying from?').length, 1)
  assert.equal(questionsIn('How are you getting to the airport?').length, 1)
  assert.equal(questionsIn('What can I book for you: a hotel or a flat?').length, 1)
  assert.equal(questionsIn("I'm well! How are you? Also, which dates work for you?").map((q) => q.text).join('|'), 'Which dates work for you?')
})

// KHA-89: "Don't answer" on a waiting task.
import { canDismiss, needsYouCount, questionsToSkip } from '../src/lib/tasks.ts'

test('a done task waits for nothing, and only open questions are skipped', () => {
  const asks = [{ id: 'q1', kind: 'approval', ask: 'clarify', status: 'open' }, { id: 'q0', kind: 'approval', ask: 'clarify', status: 'answered' },
    { id: 'p1', kind: 'approval', ask: 'approval', status: 'open' }]
  assert.deepEqual(questionsToSkip({ asks }), ['q1'])
  assert.equal(needsYouCount([{ state: 'question' }, { state: 'question', done: true }, { state: 'answered' }]), 1)
  assert.equal(canDismiss({ state: 'question' }), true)
  assert.equal(canDismiss({ state: 'question', done: true }), false)
  assert.equal(canDismiss({ state: 'working' }), false)
})
