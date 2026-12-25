import { canOfferUpdate, isNewerVersion } from '../src/lib/updateVersion.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

// KHA-56: a fresh 0.3.5 build was offered the hub's 0.3.5 update and kept showing "Update available".
test('the same version is not an update', () => {
  assert.equal(isNewerVersion('0.3.5', '0.3.5'), false)
  assert.equal(isNewerVersion('0.3.4', '0.3.5'), false)
})

test('a later version is an update', () => {
  assert.equal(isNewerVersion('0.3.6', '0.3.5'), true)
  assert.equal(isNewerVersion('0.4.0', '0.3.12'), true)
  assert.equal(isNewerVersion('0.3.10', '0.3.9'), true)
})

test('an update without a version number is still offered', () => {
  assert.equal(isNewerVersion(undefined, '0.3.5'), true)
  assert.equal(isNewerVersion('', '0.3.5'), true)
})

test('a later bundle with the same version is offered to an older build', () => {
  assert.equal(canOfferUpdate('0.3.8', '0.3.8', 200, 100, false), true)
  assert.equal(canOfferUpdate('0.3.8', '0.3.8', 200, 200, false), false)
  assert.equal(canOfferUpdate('0.3.8', '0.3.8', 200, 300, false), false)
  assert.equal(canOfferUpdate('0.3.8', '0.3.8', 200, 0, false), false)
  assert.equal(canOfferUpdate('0.3.7', '0.3.8', 200, 100, false), false)
  assert.equal(canOfferUpdate('0.3.9', '0.3.8', 200, 0, false), true)
})

test('a fresh build is not offered the release it already holds, only a later version', () => {
  assert.equal(canOfferUpdate('0.3.8', '0.3.8', 200, 100, true), false)
  assert.equal(canOfferUpdate('0.3.8-beta.13', '0.3.8-beta.13', 200, 100, true), false)
  assert.equal(canOfferUpdate('0.3.9', '0.3.8', 200, 100, true), true)
  assert.equal(canOfferUpdate('0.3.8-beta.13', '0.3.8-beta.13', 200, 100, false), true)
})
