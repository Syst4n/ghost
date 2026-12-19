import { atQuery, fillAt, firstName, modelLabel } from '../src/lib/routerText.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

test('@ at the end of the text is a bot query', () => {
  assert.equal(atQuery('ask @Co'), 'Co')
  assert.equal(atQuery('@'), '')
  assert.equal(atQuery('hotels near Termini'), undefined)
  assert.equal(atQuery('mail me@home'), undefined)
})

test('picking a bot fills its first name and a space', () => {
  assert.equal(fillAt('ask @Co', 'Connor McGregor'), 'ask @Connor ')
  assert.equal(firstName('Dana White'), 'Dana')
})

test('model ids read as their short names', () => {
  assert.equal(modelLabel('gpt-6-luna'), 'Luna')
  assert.equal(modelLabel('gpt-6.1-terra'), 'Terra')
  assert.equal(modelLabel('claude-x'), 'claude-x')
  assert.equal(modelLabel(undefined), '')
})
