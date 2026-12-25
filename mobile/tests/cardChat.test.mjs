// KHA-147: the "done" message of a card goes to the chat that raised it, not always to the bot's main chat (iPhone).
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { CARDS, cardKit, PLACES, TYPED } from '../../app/tests/support/cards.mjs'

const SRC = join(import.meta.dirname, '../src')
const kit = cardKit(SRC)
const { SignIn } = kit.load(join(SRC, 'components/SecureAsk.tsx'))
const Viewer = kit.load(join(SRC, 'app/takeover.tsx')).default

for (const [where, chat, threads, known, to] of PLACES) {
  for (const [name, [plain, done, skip]] of Object.entries(CARDS)) {
    const card = chat ? { ...plain, chat } : plain
    for (const button of [done, skip]) {
      test(`${name} from ${where}: "${button}" answers ${to}, once and without what was typed`, async () => {
        kit.setup({ card, threads, known })
        kit.draw(SignIn, { card })
        await kit.tap(button)
        assert.deepEqual(kit.seen.sent.map(([key]) => key), [to])
        assert.ok(!kit.seen.sent[0][1].includes(TYPED))
      })
    }
  }
  test(`Take over, then done in the full-screen browser, from ${where}, answers ${to}`, async () => {
    const card = { ...CARDS['browser take-over'][0], ...(chat ? { chat } : {}) }
    kit.setup({ card, threads, known })
    kit.draw(SignIn, { card })
    await kit.tap('Take over')
    const route = kit.seen.pushed[0].params
    kit.setup({ card, threads, known, route })
    kit.draw(Viewer, {})
    await kit.tap('done')
    assert.deepEqual(kit.seen.sent.map(([key]) => key), [to])
  })
}
