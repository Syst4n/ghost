// KHA-161: pinned threads on top, one flat list whose rows keep their key, and Try again.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flatRows, withPins } from '../src/lib/threadBlocks.ts'
import { questionBefore } from '../src/lib/tryAgain.ts'

const task = (chatKey, ts = 0) => ({ chatKey, key: chatKey, ts })
const block = (id, ...tasks) => ({ id, label: id, tasks, fold: id === 'archived' })
const keys = (rows) => rows.map((r) => r.key)

test('pinned threads leave their group and sit on top, newest first; an empty group goes', () => {
  const out = withPins([block('working', task('a', 1)), block('day-Today', task('b', 5), task('c', 3))], new Set(['a', 'b']))
  assert.deepEqual(out.map((b) => [b.id, b.tasks.map((t) => t.chatKey)]), [['pinned', ['b', 'a']], ['day-Today', ['c']]])
})

test('an archived thread stays archived, and pins of threads that are gone change nothing', () => {
  const blocks = [block('day-Today', task('b')), block('archived', task('z'))]
  assert.equal(withPins(blocks, new Set(['z', 'gone'])), blocks)
})

test('a thread keeps its key in every group, no key is there twice, and a folded group shows only its head', () => {
  const blocks = [block('working', task('a')), block('day-Today', task('b')), block('archived', task('z'))]
  const before = flatRows(blocks, new Set())
  assert.deepEqual(keys(before), ['head:working', 'a', 'head:day-Today', 'b', 'head:archived'])
  const after = flatRows(withPins(blocks, new Set(['b'])), new Set(['archived']))
  assert.deepEqual(keys(after), ['head:pinned', 'b', 'head:working', 'a', 'head:archived', 'z'])
  assert.equal(new Set(keys(after)).size, after.length)
})

const user = (id, more = {}) => ({ id, kind: 'user', text: `ask ${id}`, ...more })
const answer = (id) => ({ id, kind: 'assistant', text: 'ok' })

test('Try again takes the question right above the answer', () => {
  const chat = { status: 'idle', items: [user('u1'), answer('a1'), user('u2'), { id: 't', kind: 'tools' }, answer('a2')] }
  assert.equal(questionBefore(chat, 'a2').id, 'u2')
  assert.equal(questionBefore(chat, 'a1').id, 'u1')
})

test('no Try again while the bot works, for a teammate, an old photo, or an answer with no question', () => {
  const items = [user('u1'), answer('a1')]
  assert.equal(questionBefore({ status: 'streaming', items }, 'a1'), undefined)
  assert.equal(questionBefore({ status: 'idle', items: [user('u1'), { id: 'i', kind: 'incoming', text: 'x' }, answer('a1')] }, 'a1'), undefined)
  assert.equal(questionBefore({ status: 'idle', items: [user('u1', { images: ['/p.jpg'] }), answer('a1')] }, 'a1'), undefined)
  assert.equal(questionBefore({ status: 'idle', items: [answer('a1')] }, 'a1'), undefined)
  assert.equal(questionBefore({ status: 'idle', items }, 'gone'), undefined)
})
