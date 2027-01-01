// KHA-75: teammate lines for several bots, hand-off replies folded into steps, threads not failed by a retried hand-off.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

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


const { taskSection, ownChatListed, wantsThread, threadTaskOf, groupTasks } = await import('../src/lib/tasks.ts')
const { groupSteps, isDeleted, deletedKeys } = await import('../src/lib/chat.ts')
const { nextPrompt, predict } = await import('../src/lib/nextMessage.ts')

test('prediction takes only the fresh turn and selected model, then ignores late results', async () => {
  const bot = { profile: 'one', models: { mode: 'single' }, model: { model: 'default', provider: 'p' } }
  const chat = { sentAt: 10, status: 'idle', turnModel: { model: 'picked', provider: 'p' },
    items: [{ kind: 'user', text: 'question' }, { kind: 'tool', text: 'hidden' }, { kind: 'assistant', text: 'result' }] }
  assert.deepEqual(nextPrompt(chat, bot), { profile: 'one', model: 'picked', provider: 'p', question: 'question', answer: 'result' })
  assert.equal(nextPrompt({ ...chat, foreignTurn: true }, bot), undefined)
  assert.equal(nextPrompt({ ...chat, sentAt: undefined }, bot), undefined)
  const later = { ...chat, sentAt: 20 }
  let got
  predict(chat, bot, async () => ({ text: 'More?' }), update => { got = update(later) })
  await Promise.resolve()
  assert.equal(got, later)
})

test('answered work and ended threads go to Done; asks stay in Needs you', () => {
  assert.equal(taskSection('answered'), 'done')
  assert.equal(taskSection('question', false, true), 'done')
  assert.equal(taskSection('working', false, true), 'working')
  assert.equal(taskSection('approval'), 'needs')
  assert.equal(taskSection('failed'), 'needs')
  assert.equal(taskSection('answered', true), 'archived')
  const t = threadTaskOf({ key: 'mira~a1', title: 'Riga plan', created: 1, done: true }, undefined)
  assert.equal(t.done, true)
  assert.deepEqual(groupTasks([t]).map((g) => g.section), ['done'])
})

test("a bot's own chat is listed only while it waits for Owner", () => {
  assert.equal(ownChatListed(null), false)
  assert.equal(ownChatListed({ asks: [], pending: 0 }), false)
  assert.equal(ownChatListed({ asks: [], pending: 1 }), true)
  assert.equal(ownChatListed({ asks: [{}], pending: 0 }), true)
})

test('quick asks go to the chat, real work gets a thread', () => {
  assert.equal(wantsThread('turn the lights off'), false)
  assert.equal(wantsThread("what's on my calendar today?"), false)
  assert.equal(wantsThread('build a small to-do app'), true)
  assert.equal(wantsThread('find me a hotel in Riga for the weekend under 150 a night near the old town'), true)
  assert.equal(wantsThread('hi\nthere'), true)
})

test('a turn that ends on a step line shows it as the reply', () => {
  const items = [
    { id: 'u1', kind: 'user', text: 'do we have sleep mode set?' },
    { id: 'n1', kind: 'assistant', text: '@ghost is checking the saved presets.', interim: true },
    { id: 'u2', kind: 'user', text: 'and?' },
    { id: 't1', kind: 'tool', name: 'terminal', status: 'done' },
    { id: 'n2', kind: 'assistant', text: 'Checking.', interim: true },
    { id: 'a2', kind: 'assistant', text: 'Yes, it is saved.' },
  ]
  const rows = groupSteps(items)
  assert.equal(rows[1].kind, 'assistant')
  assert.equal(rows[1].interim, false)
  assert.equal(rows[3].kind, 'tools')
  assert.equal(rows[3].tools.length, 2)
  // still working: the last line stays a step
  const live = groupSteps(items.slice(0, 2), true)
  assert.equal(live[1].kind, 'tools')
})

test('deleting a message does not hide a later message with the same words', () => {
  const del = deletedKeys(['uabc', 'uold'], { uabc: 1000 })
  assert.equal(isDeleted(del, 'uabc', 999), true)
  assert.equal(isDeleted(del, 'uabc', 2000), false)
  assert.equal(isDeleted(del, 'uold', 2000), true)
  assert.equal(isDeleted(del, 'other', 1), false)
})
