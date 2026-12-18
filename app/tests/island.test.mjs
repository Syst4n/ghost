import { islandChip, islandHeading, islandItems, islandWorkChip, islandWorkSteps, islandWorking } from '../src/lib/island.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const bots = [{ profile: 'chef', name: 'Chef' }, { profile: 'spy', name: 'Spy', hidden: true }]
const pic = (p) => `pic:${p}`
const ask = (extra = {}) => ({ id: 'q1', kind: 'approval', ask: 'clarify', promptId: 'p', title: 'Which day?', detail: '', choices: ['Mon', 'Tue'], status: 'open', ts: 5, ...extra })
const action = (extra = {}) => ({ id: 'h1', profile: 'chef', action: 'send an email', detail: 'to: a@b.c', rule: '', kind: 'send', tool: 'x', ts: 1, inChat: false, ...extra })

test('nothing waits: no items and no chip', () => {
  assert.deepEqual(islandItems({ chef: { profile: 'chef', status: 'idle', items: [] } }, bots, [], pic), [])
  assert.equal(islandChip([]), '')
})

test('an open question in a thread is shown with its thread key', () => {
  const [item] = islandItems({ 'chef~t1': { profile: 'chef~t1', status: 'idle', items: [ask()] } }, bots, [], pic)
  assert.equal(item.kind, 'question')
  assert.equal(item.chatKey, 'chef~t1')
  assert.equal(item.profile, 'chef')
  assert.equal(item.picture, 'pic:chef')
  assert.deepEqual(item.choices.map((c) => c.label), ['Mon', 'Tue'])
  assert.equal(islandChip([item]), 'Question')
  assert.equal(islandHeading(item), 'Chef asks')
})

test('answered asks and hidden bots are left out', () => {
  const chats = { chef: { profile: 'chef', status: 'idle', items: [ask({ status: 'answered' })] }, spy: { profile: 'spy', status: 'idle', items: [ask({ id: 'q2' })] } }
  assert.deepEqual(islandItems(chats, bots, [action({ profile: 'spy' })], pic), [])
})

test('a permission gets the app\'s labels and a held action its own words', () => {
  const perm = ask({ id: 'p1', ask: 'approval', choices: ['once', 'deny'], ts: 9 })
  const items = islandItems({ chef: { profile: 'chef', status: 'idle', items: [perm] } }, bots, [action()], pic)
  assert.deepEqual(items.map((i) => i.kind), ['action', 'permission'])
  assert.deepEqual(items[0].choices.map((c) => c.label), ['Send it', "Don't send"])
  assert.deepEqual(items[1].choices.map((c) => c.label), ['Allow once', 'Deny'])
  assert.equal(islandChip(items), '2 waiting')
  assert.equal(islandChip([items[1]]), 'Approval')
})

test('a held action a chat already shows is not doubled', () => {
  assert.deepEqual(islandItems({}, bots, [action({ inChat: true })], pic), [])
})

// KHA-103: bots at work show on the island when nothing waits.
const user = (extra = {}) => ({ id: 'u1', kind: 'user', text: 'Find hotels in Riga', ts: 100, ...extra })

test('a working bot shows with its live line and plan, newest first', () => {
  const chats = {
    chef: { profile: 'chef', status: 'thinking', liveLine: 'Searching: riga hotels', items: [user()], todos: [
      { text: 'a', status: 'completed' }, { text: 'b', status: 'in_progress' }, { text: 'c', status: 'pending' }] },
    'chef~t2': { profile: 'chef~t2', status: 'streaming', items: [user({ id: 'u2', ts: 200 })] },
  }
  const work = islandWorking(chats, bots, pic)
  assert.deepEqual(work.map((w) => w.chatKey), ['chef~t2', 'chef'])
  assert.equal(work[1].line, 'Searching: riga hotels')
  assert.equal(work[1].picture, 'pic:chef')
  assert.equal(islandWorkSteps(work[1]), '1 of 3')
  assert.equal(work[0].line, 'Working…')
  assert.equal(islandWorkSteps(work[0]), '')
  assert.equal(islandWorkChip(work), '2 working')
  assert.equal(islandWorkChip([work[0]]), 'Working')
  assert.equal(islandWorkChip([]), '')
})

test('idle chats, hidden bots and a bot waiting for Owner are not "working"', () => {
  const chats = {
    chef: { profile: 'chef', status: 'idle', items: [user(), { id: 'a1', kind: 'assistant', text: 'Done.', ts: 120 }] },
    spy: { profile: 'spy', status: 'thinking', items: [user()] },
    'chef~t3': { profile: 'chef~t3', status: 'thinking', items: [user(), ask()] },
  }
  assert.deepEqual(islandWorking(chats, bots, pic), [])
})
