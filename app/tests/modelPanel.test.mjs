import test from 'node:test'
import assert from 'node:assert/strict'
import { planBar, usagePalette, OTHER_SESSIONS } from '../src/lib/planBar.ts'
import { prettyModel, backupLine } from '../src/lib/models.ts'
import { THINKING_STOPS, stopOf, stopsFor, thinkingSaver } from '../src/lib/thinking.ts'

test('a plan window is one bar, as long as what is used, in the colors of who used it', () => {
  const palette = usagePalette([{ profile: 'a', name: 'Ann', color: '#ff0000' }, { profile: 'b', name: 'Bob', color: '#0a0a0a' }])
  const bar = planBar({ label: 'Weekly', usedPercent: 80, botTokens: { a: 100, b: 300 }, otherTokens: 400 }, palette)
  assert.deepEqual(bar.parts.map((p) => [p.key, p.width]), [['b', 30], ['a', 10], ['other', 40]])
  assert.equal(bar.parts.at(-1).color, OTHER_SESSIONS.color)
  // Used outside without a count: that much is black, the bots share the rest by their tokens.
  const mixed = planBar({ label: 'Weekly', usedPercent: 50, botTokens: { a: 100, b: 300 }, outsidePercent: 30 }, palette)
  assert.deepEqual(mixed.parts.map((p) => [p.key, p.width, p.text]), [['b', 15, '300'], ['a', 5, '100'], ['other', 30, '~30%']])
  assert.deepEqual(planBar({ label: 'Session', usedPercent: 14, outsidePercent: 14 }, palette).parts.map((p) => [p.key, p.width]), [['other', 14]])
  assert.notEqual(palette.b.color, '#0a0a0a')  // black is for your own sessions
  assert.deepEqual(planBar({ label: 'Weekly', usedPercent: 12 }, palette), { percent: 12, total: 0, parts: [] })
})

test('models read as names and the backup says what happens', () => {
  assert.equal(prettyModel('gpt-6.2-sol'), 'GPT-6.2 Sol')
  assert.equal(prettyModel('anthropic/claude-sonnet-5-5'), 'Claude Sonnet 5.5')
  assert.equal(prettyModel('qwen2.5:3b'), 'qwen2.5:3b')
  assert.equal(backupLine(undefined), 'GPT-6 Luna')
  assert.match(backupLine({ provider: 'none', model: '' }), /No backup/)
})

test('the slider runs from off to extra high, without Auto', () => {
  assert.deepEqual(THINKING_STOPS.map((s) => s.id), ['off', 'low', 'medium', 'high', 'xhigh'])
  assert.equal(stopOf('auto'), -1)
})

test('Extra High is a stop only for a model that has it', () => {
  const providers = [{ slug: 'openai-codex', extraHigh: ['gpt-6.2-sol'] }, { slug: 'openrouter', extraHigh: [] }]
  const ids = (ref, list = providers) => stopsFor(list, ref).map((s) => s.id)
  assert.equal(ids({ provider: 'openai-codex', model: 'gpt-6.2-sol' }).at(-1), 'xhigh')
  const without = stopsFor(providers, { provider: 'openrouter', model: 'google/gemini-3.8-flash' })
  assert.deepEqual(without.map((s) => s.id), ['off', 'low', 'medium', 'high'])
  assert.equal(stopOf('xhigh', without), 3)  // a level saved for another model shows as this one's highest
  assert.equal(ids({ provider: 'openrouter', model: 'x' }, [{ slug: 'openrouter' }]).at(-1), 'xhigh')  // an older hub doesn't say
})

test('a level shows at once, only the last of several is saved, and a refused one goes back', async () => {
  let bot = { profile: 'a', thinking: 'low' }
  const sent = []
  const waiting = []
  const save = thinkingSaver((_p, change) => { bot = change(bot) }, () => bot, (_p, level) => { sent.push(level); return new Promise((ok, no) => waiting.push({ ok: () => ok({ note: 'n', level }), no: () => no(new Error('off')) })) })
  const first = save('a', 'medium')
  assert.equal(bot.thinking, 'medium')
  const second = save('a', 'high')
  const third = save('a', 'off')
  assert.equal(bot.thinking, 'off')
  waiting[0].ok()
  await first
  await second
  assert.equal(bot.thinking, 'off')  // the first answer doesn't pull the knob back
  assert.deepEqual(sent, ['medium', 'off'])
  const refused = assert.rejects(third)
  waiting[1].no()
  await refused
  assert.equal(bot.thinking, 'medium')
})
