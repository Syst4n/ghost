import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tiersOn, tierModel, toggleTier, withTiers } from '../src/lib/modelTiers.ts'

const now = { provider: 'p', model: 'one' }
const quick = { provider: 'p', model: 'quick' }
const clever = { provider: 'q', model: 'clever' }

test('the two buttons: none, one, or both', () => {
  let p = { mode: 'single' }
  p = toggleTier(p, now, 'fast'); assert.equal(p.mode, 'fast')
  p = toggleTier(p, now, 'deep'); assert.equal(p.mode, 'auto'); assert.deepEqual(tiersOn(p), ['fast', 'deep'])
  p = toggleTier(p, now, 'fast'); assert.equal(p.mode, 'deep')
  p = toggleTier(p, now, 'deep'); assert.equal(p.mode, 'single'); assert.deepEqual(tiersOn(p), [])
})

test('both models are there from the first press, and the backup stays', () => {
  const p = withTiers({ mode: 'single', backup: quick }, now, ['fast', 'deep'])
  assert.deepEqual(p, { mode: 'auto', fast: now, deep: now, backup: quick })
})

test('a model picked for a tier is found again after one model', () => {
  const both = { mode: 'auto', fast: quick, deep: clever }
  const back = withTiers(withTiers(both, quick, []), quick, ['fast', 'deep'])
  assert.deepEqual(back, both)
  assert.deepEqual(tierModel(both, now, 'deep'), clever)
  assert.deepEqual(tierModel(both, now), now)
})
