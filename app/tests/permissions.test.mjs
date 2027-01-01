import test from 'node:test'
import assert from 'node:assert/strict'
import { actingPatch, permissionSummary, permissionsFrom } from '../src/lib/permissions.ts'
import { approvalChoices, approvalFrom, approvalStep, coversLine, widerChoices } from '../src/lib/approvals.ts'

const SITE = 'sending and confirming on example.com in the bots’ browser'
const ASK = `Ghost Bot: test wants to send or confirm in the bots’ browser.\nStep: press “Connect”.\nCovers: ${SITE}\nCommand: click`

test('a question offers wider answers only when it says what they cover, and deleting never for good', () => {
  assert.deepEqual(approvalChoices(['once', 'session', 'always', 'deny'], ASK), ['once', 'session', 'always', 'deny'])
  assert.deepEqual(approvalChoices(['once', 'session', 'always', 'deny'], ASK.replace(/Covers.*\n/, '')), ['once', 'deny'])
  assert.deepEqual(widerChoices('deleting on x.com in the bots’ browser'), ['session'])
  assert.deepEqual(approvalChoices(['once', 'always', 'deny'], 'recursive delete'), ['once', 'always', 'deny'])
  assert.match(approvalStep('', ASK), /cover sending and confirming on example\.com/)
  assert.equal(approvalFrom({ id: 'a', profile: 'b', covers: SITE }).covers, SITE)
  assert.equal(coversLine(''), '')
})

test('one setting for what were two: the guard and sending, buying, deleting', () => {
  const p = (guard, actions, mode = 'smart') => permissionsFrom({ profile: 'a', guard: { installed: guard }, settings: { actions }, approvals: { mode } })
  assert.equal(p(false, 'allow').acting, 'off')
  assert.equal(p(true, 'allow').acting, 'allow')
  assert.deepEqual(actingPatch('ask', 'off'), { guard: true, settings: { actions: 'ask' } })
  assert.deepEqual(actingPatch('off', 'ask'), { guard: false })
  assert.equal(permissionSummary(p(true, 'ask')).text, 'Asks first')
  assert.equal(permissionSummary(p(true, 'ask', 'off')).level, 'auto')
  assert.equal(permissionsFrom({}), null)
})
