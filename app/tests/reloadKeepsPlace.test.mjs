import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'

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

const { reconcile } = await import('../src/lib/chat.ts')
const { resumeTail, resumeChatPage, pagingOf } = await import('../src/lib/historyPages.ts')

const { windowsStart } = await import('../src/lib/chatWindow.ts')

const says = (id, kind, text, ts) => ({ id, kind, text, ts })

test('a reload never brings older messages in above the reader', async () => {
  // 500 stored rows, the chat showed them from row 300; the answer added two. The PC sends more than that (its margin).
  const rows = Array.from({ length: 502 }, (_, i) => ({ role: 'user', content: `m${i}` }))
  const call = async (_method, p) => { const cut = rows.length - p.tail; return { messages: rows.slice(cut), older: cut } }
  const snap = await resumeTail(call, 's', 200, 300)
  assert.equal(snap.older, 300)
  assert.equal(snap.messages.length, 202)
  assert.equal(snap.messages[0].content, 'm300')
  // Without a chat on screen, or one that starts at its first message, the PC's own page stays as it is.
  assert.equal((await resumeTail(call, 's')).messages.length, 160)
  assert.equal((await resumeTail(call, 's', 200, 0)).messages.length, 260)
})

test('a chat the PC shortened meanwhile is shown as the PC has it', async () => {
  const call = async () => ({ messages: [{ role: 'user', content: 'a' }], older: 4 })
  assert.equal((await resumeTail(call, 's', 200, 300)).messages.length, 1)
})

test('the same words said twice keep each their own id when older messages come in', () => {
  const now = [says('u9', 'user', 'say ok', 900), says('a9', 'assistant', 'ok', 902.4)]
  const fresh = [says('x1', 'user', 'say ok', 100), says('x2', 'assistant', 'ok', 102), says('x3', 'user', 'say ok', 900), says('x4', 'assistant', 'ok', 904)]
  assert.deepEqual(reconcile(now, fresh).map((i) => i.id), ['x1', 'x2', 'u9', 'a9'])
})

test('a message just sent again is not taken for the one before it', () => {
  const t = Date.now() / 1000
  const now = [says('u1', 'user', 'say ok', t - 60), says('a1', 'assistant', 'ok', t - 58), { ...says('u2', 'user', 'say ok', t), pending: true }]
  const fresh = [says('x1', 'user', 'say ok', t - 60), says('x2', 'assistant', 'ok', t - 58)]
  assert.deepEqual(reconcile(now, fresh).map((i) => i.id), ['u1', 'a1', 'u2'])
})

test('desktop focus and reconnect keep the loaded boundary across whole-turn rounding', async () => {
  const rows = Array.from({ length: 5700 }, (_, id) => ({ id }))
  const call = async (_, { tail }) => {
    const older = Math.max(0, Math.floor((rows.length - tail) / 12) * 12)
    return { older, messages: rows.slice(older) }
  }
  const first = await resumeChatPage(call, 's')
  let page = { storedId: 's', ...pagingOf(first) }
  for (let i = 0; i < 60; i++) {
    const snap = await resumeChatPage(call, 's', page)
    assert.equal(snap.older, first.older)
    assert.equal(snap.messages.length, first.messages.length)
    page = { storedId: 's', ...pagingOf(snap) }
  }
  // An explicit older page and a newly arrived reply both survive.
  page.older -= 180
  page.rawRows += 180
  rows.push({ id: rows.length })
  const next = await resumeChatPage(call, 's', page)
  assert.equal(next.messages[0].id, page.older)
  assert.equal(next.messages.at(-1).id, rows.length - 1)
  assert.deepEqual(await resumeChatPage(call, 'new', page), await resumeChatPage(call, 'new'))
})

test('a Windows chat opens on a bounded tail even with thousands of unread rows', () => {
  assert.equal(windowsStart(5000), 4984)
  assert.equal(windowsStart(7), 0)
})

test('unchanged transcripts reuse the list and repeated lines keep their own IDs', () => {
  const old = Array.from({ length: 3000 }, (_, i) => says('a' + i, 'assistant', 'ok', i))
  assert.equal(reconcile(old, structuredClone(old)), old)
  const fresh = old.map((it, i) => ({ ...it, id: 'b' + i }))
  fresh.unshift(says('earlier', 'assistant', 'ok', -1))
  const next = reconcile(old, fresh)
  assert.equal(next[0].id, 'earlier')
  assert.ok(old.every((it, i) => next[i + 1] === it))
  const untimed = [says('x', 'user', 'ok'), says('y', 'user', 'ok', 9), says('z', 'user', 'ok')]
  const mixed = [says('a', 'user', 'ok'), says('b', 'user', 'ok'), says('c', 'user', 'ok', 10)]
  assert.deepEqual(reconcile(untimed, mixed).map(it => it.id), ['x', 'z', 'y'])
})
