import { believable, endedOf, pickLive, finalOf, startOf, oldestAsk } from '../src/lib/livePick.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const bots = [{ profile: 'dana', name: 'Dana White', color: '#111111', chatAccent: '#ff0000' }, { profile: 'charles', name: 'Charles', color: '#222222' }]
const task = (over) => ({ key: 'k', profile: 'dana', chatKey: 'dana', state: 'working', request: 'find hotels', ...over })
const NOW = 1_800_000_000_000

test('nothing working shows nothing', () => {
  assert.equal(pickLive([task({ state: 'answered' })], bots, new Map(), NOW), null)
})

test('a working bot shows its live line, name and accent', () => {
  const w = pickLive([task({ live: 'Searching: riga hotels…' })], bots, new Map(), NOW)
  assert.equal(w.name, 'Dana White')
  assert.equal(w.line, 'Searching: riga hotels…')
  assert.equal(w.color, '#ff0000')
  assert.equal(w.more, 0)
  assert.equal(w.state, 'working')
})

test('an approval beats a newer working task, and the other is counted', () => {
  const seen = new Map([['a', NOW - 5000]])
  const w = pickLive([task({ key: 'a', state: 'approval', title: 'Send the email?' }), task({ key: 'b', profile: 'charles', chatKey: 'charles' })], bots, seen, NOW)
  assert.equal(w.state, 'approval')
  assert.equal(w.line, 'Send the email?')
  assert.equal(w.more, 1)
})

test('among working tasks the newest is shown', () => {
  const seen = new Map([['old', NOW - 60000], ['new', NOW - 1000]])
  const w = pickLive([task({ key: 'old' }), task({ key: 'new', profile: 'charles', chatKey: 'charles' })], bots, seen, NOW)
  assert.equal(w.profile, 'charles')
})

test('a recent request time starts the clock; an old one does not', () => {
  assert.equal(startOf(task({ ts: NOW - 30000 }), new Map(), NOW), NOW - 30000)
  assert.equal(startOf(task({ ts: (NOW - 30000) / 1000 }), new Map(), NOW), NOW - 30000)
  assert.equal(startOf(task({ ts: NOW - 7 * 3600 * 1000 }), new Map(), NOW), NOW)
})

test('a stopped task is forgotten so the next request starts its own clock', () => {
  const seen = new Map()
  pickLive([task()], bots, seen, NOW)
  pickLive([task({ state: 'answered' })], bots, seen, NOW + 1000)
  assert.equal(seen.size, 0)
})

test('when the shown task ends it leaves done or failed on the lock screen; stopped goes at once', () => {
  const last = pickLive([task()], bots, new Map(), NOW)
  assert.equal(finalOf(last, [task({ state: 'answered' })]).state, 'done')
  assert.equal(finalOf(last, [task({ state: 'failed' })]).state, 'failed')
  assert.equal(finalOf(last, [task({ state: 'stopped' })]), null)
})

test("the bot's plan shows as steps finished of steps in all", () => {
  const plan = [{ text: 'a', status: 'completed' }, { text: 'b', status: 'in_progress' }, { text: 'c', status: 'pending' }]
  const w = pickLive([task()], bots, new Map(), NOW, (key) => key === 'dana' ? plan : undefined)
  assert.equal(w.done, 1)
  assert.equal(w.total, 3)
  assert.equal(finalOf(w, [task({ state: 'answered' })]).done, 3)
})

// Approve / Deny on the activity (KHA-103): the oldest hub approval of the bot that waits, worded for what it does.
const labels = (kind) => (kind === 'send' ? { allow: 'Send it', deny: "Don't send" } : { allow: 'Approve', deny: 'Deny' })
const approvals = [
  { id: 'late', profile: 'dana', ts: 20, kind: 'other' },
  { id: 'first', profile: 'dana', ts: 10, kind: 'send' },
  { id: 'other-bot', profile: 'charles', ts: 1, kind: 'other' },
]

test('a waiting approval carries the oldest ask of its bot and the right words', () => {
  const w = pickLive([task({ state: 'approval', title: 'Send the email?' })], bots, new Map(), NOW, undefined, oldestAsk(approvals, labels))
  assert.equal(w.ask, 'first')
  assert.equal(w.allow, 'Send it')
  assert.equal(w.deny, "Don't send")
})

test('working tasks and questions get no buttons', () => {
  const askOf = oldestAsk(approvals, labels)
  assert.equal(pickLive([task()], bots, new Map(), NOW, undefined, askOf).ask, undefined)
  assert.equal(pickLive([task({ state: 'question' })], bots, new Map(), NOW, undefined, askOf).ask, undefined)
  assert.equal(pickLive([task({ state: 'approval', profile: 'nobody', chatKey: 'nobody' })], bots, new Map(), NOW, undefined, askOf).ask, undefined)
})

test('the last state left on the lock screen has no buttons', () => {
  const w = pickLive([task({ state: 'approval' })], bots, new Map(), NOW, undefined, oldestAsk(approvals, labels))
  const last = finalOf(w, [])
  assert.equal(last.state, 'done')
  assert.equal(last.ask, undefined)
  assert.equal(last.allow, undefined)
})

// Owner, 22 Dec 2026: the island still said Working after the answer.
test('a working state from before the phone slept is not believed until its chat has loaded', () => {
  const old = task({ key: 'a' })
  const other = task({ key: 'b', profile: 'charles', chatKey: 'charles' })
  const only = (key) => (k) => k === key
  assert.equal(believable([old, other], only('charles'), 'dana'), null)
  assert.deepEqual(believable([old, other], only('charles')).map((t) => t.key), ['b'])
  assert.deepEqual(believable([task({ state: 'answered' })], () => false, 'dana').length, 1)
})

test("the hub's word on the turn ends the activity: a check, an error, or nothing", () => {
  const last = pickLive([task()], bots, new Map(), NOW)
  assert.equal(endedOf(last, 'done').state, 'done')
  assert.equal(endedOf(last, 'failed').state, 'failed')
  assert.equal(endedOf(last, 'stopped'), null)
  assert.equal(endedOf(last, null), null)
})
