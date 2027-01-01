// KHA-154: answers written on screen, the work row, and a startup copy of every bot's chat.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { maySilence, mergeWords, nextShown, safeCut, tidyPartial } from '../src/lib/streamText.ts'
import { firstRow, isAnswering, withWork, workedFor } from '../src/lib/workRows.ts'
import { previewAhead, CACHED_ITEMS, OTHER_ITEMS, buildSnapshot, fitSnapshot, snapshotKeys } from '../src/lib/startupCache.ts'

const says = (id, kind, ts, over = {}) => ({ id, kind, ts, text: 'x', ...over })
const steps = (id, ...ts) => ({ id, kind: 'tools', tools: ts.map((t, i) => ({ id: `${id}${i}`, name: 'web', ts: t })) })

test('the words come at an even pace, catch up with a backlog, and always arrive', () => {
  for (const total of [1, 40, 5000]) {
    let shown = 0, ticks = 0
    while (shown < total) { const next = nextShown(shown, total, true); assert.ok(next > shown && next <= total); shown = next; ticks++ }
    assert.ok(ticks <= 40, `${total} letters took ${ticks} ticks`)
  }
  assert.equal(nextShown(10, 10), 10)
})

test('a cut never falls inside an emoji', () => {
  assert.equal(safeCut('a😀b', 2), 3)
  assert.equal(safeCut('abc', 2), 2)
})

test('half-written Markdown shows no marks', () => {
  assert.equal(tidyPartial('The **cheap'), 'The **cheap**')
  assert.equal(tidyPartial('The **'), 'The ')
  assert.equal(tidyPartial('The **cheap*'), 'The **cheap**')
  assert.equal(tidyPartial('See [the shop](https://wil'), 'See the shop')
  assert.equal(tidyPartial('See [the shop](https://w.se) now'), 'See [the shop](https://w.se) now')
  assert.equal(tidyPartial('Run `npm'), 'Run `npm`')
  assert.equal(tidyPartial('One\n- '), 'One\n')
  assert.equal(tidyPartial('Pick\n```choices\nA\nB'), 'Pick')
  assert.equal(tidyPartial('Code\n```js\nlet a = **'), 'Code\n```js\nlet a = **')
})

test('a table being written shows no raw pipes', () => {
  const head = '| Bag | Weight |'
  const table = head + '\n|---|---|\n| 1 | 30 |'
  // The header waits for its divider instead of showing as words with pipes.
  for (const part of ['|', '| Bag | Wei', head, head + '\n', head + '\n|', head + '\n|-']) {
    assert.equal(tidyPartial('Total: 60 kg\n\n' + part), 'Total: 60 kg\n\n', JSON.stringify(part))
  }
  assert.equal(tidyPartial(head + '\n|--'), head + '\n|--')
  // A row half way through is drawn inside the table, not under it.
  assert.equal(tidyPartial(table + '\n| 3'), table + '\n| 3 |')
  assert.equal(tidyPartial(table + '\n| 3 | **1'), table + '\n| 3 | **1** |')
  assert.equal(tidyPartial(table), table)
  assert.equal(tidyPartial(table + '\n\nThree bags'), table + '\n\nThree bags')
  assert.equal(tidyPartial('Code\n```\n| not a table'), 'Code\n```\n| not a table')
})

test('a silent reply is held back while it is written', () => {
  assert.ok(maySilence('[SIL'))
  assert.ok(!maySilence('[1] first'))
  assert.ok(!maySilence('Hello'))
})

test('words that come together are one message; another chat or bot keeps its own', () => {
  const d = (profile, text, session_id = 's') => ({ type: 'event', profile, event: { type: 'message.delta', session_id, payload: { text } } })
  const out = mergeWords([d('a', 'He'), d('a', 'llo'), d('b', 'x'), d('a', '!'), d('a', '?', 't')])
  assert.deepEqual(out.map((m) => [m.profile, m.event.payload.text]), [['a', 'Hello'], ['b', 'x'], ['a', '!'], ['a', '?']])
})

test('the work row is live while the bot works, and folds with its time when the answer comes', () => {
  const asked = says('u', 'user', 100)
  assert.equal(withWork([asked, steps('g', 102, 105)], true)[1].live, true)
  // The next "I'll look at…" line being written does not fold it; the answer does.
  const line = says('a', 'assistant', 108, { streaming: true, text: 'Next I look at ICA.' })
  assert.equal(withWork([asked, steps('g', 102), line], true)[1].live, true)
  const answer = { ...line, text: 'Willys is cheapest.\n\n- 21.90 kr' }
  const folded = withWork([asked, steps('g', 102), answer], true)[1]
  assert.equal(folded.live, undefined)
  assert.equal(folded.took, 8)
  assert.equal(withWork([asked, steps('g', 102, 105)], false)[1].took, 5)
  assert.equal(withWork([steps('g')], false)[0].took, undefined)
  assert.ok(isAnswering(answer) && !isAnswering(line) && !isAnswering(undefined))
})

test('the progress line keeps the user clock, a previous answer never starts another clock', () => {
  const ask = says('u', 'user', 2500)
  const line = says('p', 'assistant', 2502)
  const answer = says('a', 'assistant', 2527)
  const group = steps('g', 2503, 2521)
  const previous = says('old', 'assistant', 49)
  const divider = says('stamp', 'meta', 2500, { variant: 'time' })
  const rows = withWork([previous, divider, ask, line, group, answer], false, [{ ...line, interim: true }])
  assert.equal(rows[4].took, 27)
  const partial = withWork([previous, steps('note', 2502), divider, group, answer], false)
  assert.equal(partial[1].took, undefined)
  assert.equal(partial[3].took, 24)
  assert.equal(withWork([ask, group, says('other', 'incoming', 8000)], false)[1].took, 21)
})

test('a newer roster preview refreshes only a stale, idle main chat', () => {
  const chat = { loaded: true, status: 'idle', items: [says('a', 'assistant', 10), ...steps('g', 200).tools.map(t => ({...t, kind: 'tool'}))] }
  const bot = { preview: 'a newer answer', lastActive: 100 }
  assert.ok(previewAhead(chat, bot))
  assert.ok(!previewAhead({ ...chat, status: 'thinking' }, bot))
  assert.ok(!previewAhead({ ...chat, loaded: false }, bot))
  assert.ok(!previewAhead(chat, { ...bot, lastActive: 10.6 }))
  assert.ok(!previewAhead(chat, undefined))
  assert.ok(!previewAhead({ ...chat, items: [...chat.items, says('u', 'user', 102)] }, bot))
})

test('an older turn never becomes live again', () => {
  const rows = withWork([says('u', 'user', 1), steps('g', 2), says('a', 'assistant', 9), says('u2', 'user', 20)], true)
  assert.equal(rows[1].live, undefined)
})

test('the time reads like a clock', () => {
  assert.deepEqual([0.2, 8, 60, 86, 3900].map(workedFor), ['1s', '8s', '1m', '1m 26s', '1h 5m'])
})

test("every bot's chat is in the startup copy, the first two in full; a big copy drops the others first", () => {
  const items = Array.from({ length: 60 }, (_, i) => ({ id: `m${i}`, kind: 'assistant', text: 'hi', ts: i }))
  const keys = snapshotKeys('home', 'last', ['home', 'c', 'd'])
  assert.deepEqual(keys, ['home', 'last', 'c', 'd'])
  const chats = Object.fromEntries(keys.map((k) => [k, { profile: k, loaded: true, status: 'idle', items, thinking: false, deliveries: {} }]))
  const snap = buildSnapshot({ bots: [], sections: [], userName: '', chats, keys, lastOpen: 'last' })
  assert.deepEqual(keys.map((k) => snap.chats[k].length), [CACHED_ITEMS, CACHED_ITEMS, OTHER_ITEMS, OTHER_ITEMS])
  const two = JSON.stringify({ ...snap, chats: { home: items.slice(-10), last: items.slice(-10) } }).length
  assert.deepEqual(Object.keys(fitSnapshot(snap, two + 20).chats), ['home', 'last'])
})

test('a chat opens with just enough rows to fill the screen, all of a short one', () => {
  const rows = Array.from({ length: 100 }, () => ({ kind: 'assistant', text: 'one line' }))
  const at = firstRow(rows, 850)
  assert.ok(100 - at >= 25 && 100 - at <= 32, String(100 - at))
  assert.equal(firstRow(rows.slice(0, 5), 850), 0)
  assert.equal(firstRow([{ kind: 'user', text: 'a' }, { kind: 'assistant', text: 'long '.repeat(4000) }, { kind: 'assistant', text: 'long '.repeat(400) }], 850), 1)
})
