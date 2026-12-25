import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
registerHooks({ resolve: (s, c, next) => next(s.startsWith('./') && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) })
const { AUTOMATIC, modelHint, newBotChoices, SAME_AS_STANLY, startModel } = await import('../src/lib/vision.ts')

// A list as the hub really sends it (KHA-156): 18 ChatGPT models with gpt-6-luna as number 15, after two long sources.
const chatgpt = ['gpt-6.3-astra', 'gpt-6.3-astra-900k', 'gpt-6.2-astra', 'gpt-6.2-astra-900k', 'gpt-6.2-sol', 'gpt-6.2-sol-900k', 'gpt-6.1-terra', 'gpt-6.1-terra-900k',
  'gpt-6.1-sol', 'gpt-6.1-sol-900k', 'gpt-6-astra', 'gpt-6-astra-900k', 'gpt-6-sol', 'gpt-6-sol-900k', 'gpt-6-luna', 'gpt-6-luna-900k', 'gpt-5.6-luna', 'gpt-5.6-luna-900k']
const router = Array.from({ length: 77 }, (_, i) => `maker/model-${i}`)
const providers = [
  { slug: 'ollama', name: 'Ollama', authenticated: true, kind: 'local', models: [] },
  { slug: 'openrouter', name: 'OpenRouter', authenticated: true, kind: 'cloud', models: router, vision: { 'maker/model-0': false } },
  { slug: 'anthropic', name: 'Anthropic', authenticated: false, kind: 'cloud', models: ['claude-x'] },
  { slug: 'openai-codex', name: 'ChatGPT', authenticated: true, kind: 'cloud', models: chatgpt },
]
const ref = (model) => ({ provider: 'openai-codex', model })
const auto = { model: ref('gpt-6-luna'), models: { mode: 'auto', fast: ref('gpt-6-luna'), deep: ref('gpt-6.1-terra') } }
const bots = [auto, auto, { ...auto, models: { ...auto.models, deep: ref('gpt-6.2-sol') } }, { model: ref('gpt-6-luna') }, auto]

// Nothing usable is hidden, nothing is there twice, a source nobody signed in to stays out.
const all = newBotChoices(providers, bots)
assert.equal(all.length, chatgpt.length + router.length)
assert.equal(new Set(all.map((c) => `${c.provider}|${c.model}`)).size, all.length)
assert.ok(!all.some((c) => c.provider === 'anthropic'))
// The bots' own models lead: fast, middle, strong.
assert.deepEqual(all.slice(0, 3).map((c) => c.model), ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'])
assert.equal(all[chatgpt.length].provider, 'openrouter')
assert.equal(all.at(-1).model, 'maker/model-0') // no pictures: last in its source
// No bots yet: the hub's own order, still complete.
assert.ok(newBotChoices(providers).some((c) => c.model === 'gpt-6-luna'))
assert.deepEqual(newBotChoices([]), [])

// What the forms send.
assert.deepEqual(startModel(AUTOMATIC), { model: { mode: 'auto' } })
assert.deepEqual(startModel(SAME_AS_STANLY), {})
assert.deepEqual(startModel('ollama|a|b'), { model: { provider: 'ollama', model: 'a|b' } })
assert.match(modelHint(AUTOMATIC, []), /fast model/)
assert.match(modelHint('openrouter|maker/model-0', all), /can't read photos/)
assert.equal(modelHint('openai-codex|gpt-6-luna', all), '')
console.log('ok')
