import { fileTarget, pickBot, shortcutLabel } from '../src/lib/quickAsk.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const bots = [{ profile: 'ghost', name: 'Ghost' }, { profile: 'pace', name: 'Pace' }]

test('the Ask box keeps the bot already picked', () => {
  assert.equal(pickBot(bots, 'pace', 'ghost'), 'pace')
})

test('the Ask box offers the bot asked last, then the first', () => {
  assert.equal(pickBot(bots, '', 'pace'), 'pace')
  assert.equal(pickBot(bots, 'gone', 'also-gone'), 'ghost')
  assert.equal(pickBot([], '', 'pace'), '')
})

test('files go to the open chat, else the first visible bot', () => {
  const roster = [{ profile: 'secret', hidden: true }, { profile: 'ghost' }, { profile: 'pace' }]
  assert.equal(fileTarget('pace', roster), 'pace')
  assert.equal(fileTarget('', roster), 'ghost')
  assert.equal(fileTarget('deleted', roster), 'ghost')
  assert.equal(fileTarget('', []), '')
})

test('shortcuts read in Mac words', () => {
  assert.equal(shortcutLabel('Alt+Space'), '⌥ Option + Space')
  assert.equal(shortcutLabel('Super+Shift+g'), '⌘ Command + ⇧ Shift + G')
})
