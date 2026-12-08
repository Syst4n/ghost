import { approvalAge, approvalBadge, approvalFrom, approvalGone, approvalHeadline, approvalStep, withApproval, withoutApproval } from '../src/lib/approvals.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const raw = { id: 'abcdefgh12345678', profile: 'chef', action: 'send or post in the browser', detail: "page.click('Send')", rule: '', kind: 'send', tool: 'browser', ts: 100, requestId: 'srq-1' }

test('a hub approval is read field by field', () => {
  const item = approvalFrom(raw)
  assert.equal(item.id, 'abcdefgh12345678')
  assert.equal(item.kind, 'send')
  assert.equal(item.requestId, undefined) // the apps never hold Hermes' own request id
  assert.equal(approvalFrom({ id: 'x' }), null)
  assert.equal(approvalFrom(null), null)
  assert.equal(approvalFrom({ ...raw, kind: 'wire', action: '' }).kind, 'other')
  assert.equal(approvalFrom({ ...raw, action: '' }).action, 'take an action that needs your OK')
})

test('the list keeps one card per request, oldest first', () => {
  const a = approvalFrom(raw)
  const b = approvalFrom({ ...raw, id: 'later-one-123', ts: 200 })
  const list = withApproval(withApproval(withApproval([], b), a), a)
  assert.deepEqual(list.map((x) => x.id), ['abcdefgh12345678', 'later-one-123'])
  assert.deepEqual(withoutApproval(list, 'later-one-123').map((x) => x.id), ['abcdefgh12345678'])
})

test('the card reads plainly', () => {
  assert.equal(approvalHeadline('Chef', { action: 'send or post in the browser' }), 'Chef wants to send or post in the browser')
  assert.equal(approvalHeadline('', { action: 'delete files' }), 'A bot wants to delete files')
  assert.equal(approvalBadge('buy'), 'Pay')
  assert.equal(approvalAge(100, 130), 'just now')
  assert.equal(approvalAge(100, 400), '5 min ago')
  assert.equal(approvalAge(0, 7300), '2 h ago')
  assert.ok(approvalGone(410) && !approvalGone(503))
})

test("the chat's own card shows the step, not Hermes' rule label", () => {
  assert.equal(approvalStep('<terminal> (plugin approval rule)', 'Ghost Bot: default wants to delete files (matched "rm").'), 'Wants to delete files')
  assert.equal(approvalStep('rm -rf ~/old', 'recursive delete'), 'rm -rf ~/old')
  assert.equal(approvalStep('', ''), 'Run a sensitive action')
  assert.equal(approvalFrom({ ...raw, inChat: true }).inChat, true)
  assert.equal(approvalFrom(raw).inChat, false)
})
