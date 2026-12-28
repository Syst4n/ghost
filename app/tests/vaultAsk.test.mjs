import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerVaultRequest, LOGIN_DONE, loginMissing, loginResult } from '../src/lib/secure.ts'

const card = { id: 'fixture', want: 'login', profile: 'test-a', site: 'https://example.test' }
const values = { username: 'fixture', password: 'fixture-only-password' }

test('a confirmed Vault response carries only metadata into chat state', async () => {
  const result = await answerVaultRequest(card, values, async (body) => {
    assert.deepEqual(body, { id: 'fixture', values })
    return { ok: true, done: 'done', label: 'Example', saved: ['test-a'] }
  })
  assert.equal(result.updated.done, 'done')
  assert.ok(result.message)
  assert.ok(!JSON.stringify(result).includes(values.password))
  const partial = await answerVaultRequest(card, values, async () => ({ ok: true, done: 'done', unavailable: ['test-a'] }))
  assert.equal(partial.message, undefined)
  const oldHub = await answerVaultRequest(card, values, async () => ({ ok: true, done: 'done', saved: ['test-b'] }))
  assert.equal(oldHub.message, undefined)
  assert.deepEqual(oldHub.updated.unavailable, ['test-a'])
})

test('skipping posts only the id and requires hub confirmation', async () => {
  await assert.rejects(answerVaultRequest(card, null, async (body) => {
    assert.deepEqual(body, { id: 'fixture', skip: true })
    return { error: 'already answered' }
  }), /already answered/)
  await assert.rejects(answerVaultRequest(card, null, async () => { throw new Error('offline') }), /offline/)
  await assert.rejects(answerVaultRequest(card, null, async () => ({})), /did not confirm/)
  const skipped = await answerVaultRequest(card, null, async () => ({ ok: true, done: 'skipped' }))
  assert.equal(skipped.updated.done, 'skipped')
  assert.ok(skipped.message)
})

test('a sign-in card that should save asks for both fields', () => {
  assert.match(loginMissing('me@x.test', '', true), /password too/)
  assert.match(loginMissing('', 'pw', true), /user name too/)
  assert.equal(loginMissing('me@x.test', '', false), '')
  assert.equal(loginMissing('me@x.test', 'pw', true), '')
  assert.ok(loginMissing(' ', '', false))
})

test('the answered sign-in card says what really happened', () => {
  const half = { ...card, filled: ['username'], saved: true }
  assert.match(loginResult(half, 'x.test', 'Ghost').title, /Only the user name/)
  assert.match(LOGIN_DONE(half), /not the password.*botctl login --site/)
  const full = { ...card, filled: ['username', 'password'], notSaved: 'TimeoutError' }
  assert.match(loginResult(full, 'x.test', 'Ghost').detail, /Not saved to your Vault: TimeoutError\./)
  assert.match(LOGIN_DONE(full), /I typed my login/)
})
