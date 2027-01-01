import assert from 'node:assert/strict'
import { test } from 'node:test'
import { movement, summary, windows } from '../scripts/chat-motion.mjs'
import { pickIphone } from '../scripts/pick-iphone.mjs'

test('one glide to the end has no turns; a dip and a jump back has them', () => {
  assert.deepEqual(movement([100, 120, 140, 160]), { up: 60, down: 0, turns: 0 })
  assert.deepEqual(movement([100, 60, 160, 150]), { up: 100, down: 50, turns: 2 })
  assert.deepEqual(movement([100, 101, 100, 101]), { up: 0, down: 0, turns: 0 })
  assert.deepEqual(movement([]), { up: 0, down: 0, turns: 0 })
})

test('slow drift adds up instead of being lost', () => {
  assert.equal(movement([0, 1, 2, 3, 4]).up, 4)
})

test('a send is followed until a finger touches the list or the next send', () => {
  const list = [[0, 'send'], [10, 'scroll', 100], [20, 'end', 1], [30, 'scroll', 60], [40, 'uigap', 50], [50, 'scroll', 160], [60, 'drag'], [70, 'scroll', 0], [80, 'send'], [90, 'scroll', 5], [9000, 'scroll', 900]]
  const [first, second] = windows(list, 'send').map(summary)
  assert.deepEqual([first.up, first.down, first.turns, first.ends, first.settled, first.uiWorst], [100, 40, 1, 1, 50, 50])
  assert.deepEqual([second.up, second.settled], [0, 10])
})

test('the iPhone on the cable is picked, never a simulator, an iPad or an unpaired phone', () => {
  const d = (identifier, deviceType, transportType, pairingState = 'paired', reality = 'physical') =>
    ({ identifier, hardwareProperties: { deviceType, reality }, connectionProperties: { transportType, pairingState } })
  const list = [d('sim', 'iPhone', undefined, 'paired', 'virtual'), d('pad', 'iPad', 'wired'), d('new', 'iPhone', 'wired', 'unpaired'), d('wifi', 'iPhone', 'localNetwork'), d('cable', 'iPhone', 'wired')]
  assert.equal(pickIphone({ result: { devices: list } }), 'cable')
  assert.equal(pickIphone({ result: { devices: list.slice(0, 4) } }), 'wifi')
  assert.equal(pickIphone({ result: { devices: [] } }), '')
})
