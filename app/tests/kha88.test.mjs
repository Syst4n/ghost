// KHA-88: a bot's questions come one at a time with "2/4".
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { askStep, foldedQuestion, stepLabel } from '../src/lib/askSteps.ts'

const user = { id: 'u', kind: 'user', text: 'Plan me a trip to London', ts: 1 }
const step = (n, id = 't') => ({ id, kind: 'tool', callId: id, name: 'clarify', status: 'running',
  args: { questions: Array.from({ length: n }, (_, i) => ({ question: `Q${i + 1}?` })) } })
const q = (id, status = 'open') => ({ id, kind: 'approval', ask: 'clarify', promptId: id, title: id, detail: '', choices: [], status })

test('the clarify step gives the set size, so the first question already says 1/3', () => {
  const items = [user, step(3), q('a')]
  assert.deepEqual(askStep(items, 'a'), { n: 1, total: 3 })
  assert.equal(stepLabel(askStep(items, 'a')), '1/3')
})

test('answering moves to the next one: 2/3, and the answered one folds', () => {
  const items = [user, step(3), q('a', 'answered'), q('b')]
  assert.deepEqual(askStep(items, 'b'), { n: 2, total: 3 })
  assert.equal(foldedQuestion(items, 'a'), true)
  assert.equal(foldedQuestion(items, 'b'), false)
})

test('a follow-up call after the bot thinks again starts a new set', () => {
  const items = [user, step(2, 't1'), q('a', 'answered'), q('b', 'answered'), { id: 'x', kind: 'tool', callId: 'x', name: 'web_search', status: 'done' },
    step(1, 't2'), q('c')]
  assert.equal(askStep(items, 'c'), null)
  assert.deepEqual(askStep(items, 'b'), { n: 2, total: 2 })
})

test('a single question has no counter; without the step the count comes from the chat', () => {
  assert.equal(askStep([user, step(1), q('a')], 'a'), null)
  assert.deepEqual(askStep([user, q('a', 'answered'), q('b')], 'b'), { n: 2, total: 2 })
})

test('an approval is not a question', () => {
  assert.equal(askStep([user, { ...q('a'), ask: 'approval' }], 'a'), null)
})
