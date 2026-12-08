import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.startsWith('.') || /\.[a-z]+$/i.test(specifier)) throw error
      return next(specifier + '.ts', context)
    }
  },
})

const { applyEvent, itemsFromHistory, lostSteers, reconcile, withoutDeliveredSteers } = await import('../src/lib/chat.ts')

const users = (items) => items.filter((i) => i.kind === 'user').map((i) => i.text)

test('a steer that also came back as its own turn shows once, without the label', () => {
  const items = itemsFromHistory([
    { role: 'user', content: 'set up the PC', timestamp: 1 },
    { role: 'assistant', content: 'On it', timestamp: 2 },
    { role: 'user', display_kind: 'steer', content: '[OUT-OF-BAND USER MESSAGE]\nboth red 35%\n[END OUT-OF-BAND USER MESSAGE]', timestamp: 3 },
    { role: 'assistant', content: 'Done with the PC', timestamp: 4 },
    { role: 'user', content: 'both red 35%', timestamp: 5 },
    { role: 'assistant', content: 'Both lights are red at 35%', timestamp: 6 },
  ])
  assert.deepEqual(users(items), ['set up the PC', 'both red 35%'])
  assert.ok(items.every((i) => !i.steered))
})

test('the label goes when the answer ends', () => {
  const chat = { profile: 'x', items: [{ id: 'u1', kind: 'user', text: 'hi', steered: true, steerSent: true }], status: 'thinking' }
  const after = applyEvent(chat, { type: 'message.complete', payload: { text: 'ok' } })
  assert.equal(after.items.find((i) => i.id === 'u1').steered, false)
  assert.equal(after.status, 'idle')
})

test('a steer missing from the transcript is reported lost; a delivered or joined one is not', () => {
  const local = { id: 'u9', kind: 'user', text: 'both red 35%', steerSent: true, ts: Date.now() / 1000 }
  const fresh = itemsFromHistory([{ role: 'user', content: 'set up the PC', timestamp: 1 }, { role: 'assistant', content: 'Done', timestamp: 2 }])
  const lost = { profile: 'x', status: 'idle', items: reconcile([local], fresh) }
  assert.deepEqual(lostSteers(lost).map((i) => i.text), ['both red 35%'])
  const delivered = itemsFromHistory([{ role: 'user', display_kind: 'steer', content: 'both red 35%', timestamp: 1 }])
  assert.deepEqual(lostSteers({ profile: 'x', status: 'idle', items: reconcile([local], delivered) }), [])
  const joined = { profile: 'x', status: 'idle', items: [...itemsFromHistory([{ role: 'user', content: 'first\n\n[Additional user correction]\nboth red 35%', timestamp: 1 }]), local] }
  assert.deepEqual(lostSteers(joined), [])
  assert.equal(users(withoutDeliveredSteers(joined).items).length, 1)
  assert.deepEqual(lostSteers({ ...lost, status: 'thinking' }), [])
})

test('a message shown twice after a failed turn shows once, and is not sent again', () => {
  const now = Date.now() / 1000
  const local = [{ id: 'u1', kind: 'user', text: 'Hi', ts: now }, { id: 'u2', kind: 'user', text: 'Hi', ts: now + 1 }]
  const fresh = [{ id: 'f1', kind: 'user', text: 'Hi', ts: now }, { id: 'e1', kind: 'error', text: 'Usage limit reached' }]
  assert.deepEqual(users(reconcile(local, fresh)), ['Hi'])
  const steer = { id: 's1', kind: 'user', text: 'also this', ts: now, steerSent: true }
  const chat = { profile: 'x', status: 'idle', items: [{ id: 'f1', kind: 'user', text: 'Hi', ts: now }, steer, { id: 'e1', kind: 'error', text: 'Usage limit reached' }] }
  assert.deepEqual(lostSteers(chat), [])
})

test('two real messages with the same words both stay', () => {
  const now = Date.now() / 1000
  const local = [{ id: 'u1', kind: 'user', text: 'ok', ts: now - 300 }, { id: 'u2', kind: 'user', text: 'ok', ts: now, pending: true }]
  const fresh = [{ id: 'f1', kind: 'user', text: 'ok', ts: now - 300 }]
  assert.deepEqual(users(reconcile(local, fresh)), ['ok', 'ok'])
})
