// KHA-147: the "done" message of a card goes to the chat that raised it, not always to the bot's main chat (Mac).
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { CARDS, cardKit, PLACES, TYPED } from './support/cards.mjs'
import { placeSignIns } from '../src/lib/secure.ts'

const SRC = join(import.meta.dirname, '../src')
const kit = cardKit(SRC)
const { SignInCardView } = kit.load(join(SRC, 'components/SecureAsk.tsx'))
const { TakeoverView } = kit.load(join(SRC, 'components/Takeover.tsx'))

for (const [where, chat, threads, known, to] of PLACES) {
  for (const [name, [plain, done, skip]] of Object.entries(CARDS)) {
    const card = chat ? { ...plain, chat } : plain
    for (const button of [done, skip]) {
      test(`${name} from ${where}: "${button}" answers ${to}, once and without what was typed`, async () => {
        kit.setup({ card, threads, known })
        kit.draw(SignInCardView, { card })
        await kit.tap(button)
        assert.deepEqual(kit.seen.sent.map(([key]) => key), [to])
        assert.ok(!kit.seen.sent[0][1].includes(TYPED))
      })
    }
  }
  test(`I'm done inside the take-over window, from ${where}, answers ${to}`, async () => {
    kit.setup({ threads, known })
    kit.draw(TakeoverView, { profile: 'chef', chat, botName: 'Chef', fromCard: true, cardId: 'c1', onClose() {}, variant: 'dialog' })
    await kit.tap('done')
    assert.deepEqual(kit.seen.sent.map(([key]) => key), [to])
  })
}

test('a card shows in the thread that raised it, not in the main chat or another thread', () => {
  const shown = (card, key, list = ['chef~t1', 'chef~t2']) =>
    placeSignIns([], [{ id: 'c', slug: '', url: '', profile: 'chef', at: Date.now(), ...card }], key.split('~')[0], key, (k) => list.includes(k)).length === 1
  assert.deepEqual(['chef', 'chef~t1', 'chef~t2'].map((key) => shown({ chat: 'chef~t1' }, key)), [false, true, false])
  assert.deepEqual(['chef', 'chef~t1'].map((key) => shown({ chat: 'chef' }, key)), [true, false])
  assert.equal(shown({ chat: 'chef~gone' }, 'chef'), true) // its thread was deleted: never out of sight
  assert.equal(shown({}, 'chef'), true) // an older card, as before
  // A hand-off (KHA-63): the teammate's card also shows in the asking bot's chat; one raised in a thread stays there.
  assert.equal(shown({ chat: 'chef', shownIn: 'default' }, 'default'), true)
  assert.deepEqual(['chef', 'default', 'default~a'].map((key) => shown({ chat: 'default~a', shownIn: 'default' }, key, ['default~a'])), [false, false, true])
})
