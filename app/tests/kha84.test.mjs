// KHA-84 (10 Dec 2026): board actions (copy, paste, duplicate, layers, lock) and provider marks for the step pickers.
import assert from 'node:assert/strict'
import { test } from 'node:test'

const wf = await import('../src/lib/workflows.ts')
const providers = await import('../src/lib/providers.ts')

const sample = () => {
  const t = wf.newNode('trigger', 0, 0)
  const a = wf.newNode('agent', 300, 0)
  const o = wf.newNode('output', 600, 0)
  return wf.connect(wf.connect({ id: 'w', name: 'x', active: false, nodes: [t, a, o], edges: [] }, t.id, a.id), a.id, o.id)
}

test('copy keeps the steps and only the arrows between them; paste adds fresh copies, moved', () => {
  const s = sample()
  const [, a, o] = s.nodes
  const clip = wf.copyNodes(s, new Set([a.id, o.id]))
  assert.equal(clip.nodes.length, 2)
  assert.equal(clip.edges.length, 1) // trigger -> agent is left behind
  const { workflow, ids } = wf.pasteNodes(s, clip, 40, 40)
  assert.equal(workflow.nodes.length, 5)
  assert.equal(workflow.edges.length, 3)
  assert.ok(ids.every((id) => !s.nodes.some((n) => n.id === id)))
  const copy = workflow.nodes.find((n) => n.id === ids[0])
  assert.deepEqual([copy.x, copy.y], [a.x + 40, a.y + 40])
  assert.notEqual(copy.fields, a.fields) // its own fields, not shared
  assert.equal(s.nodes.length, 3) // the original is untouched
})

test('duplicate is a copy right next to the original', () => {
  const s = sample()
  const { workflow, ids } = wf.duplicateNodes(s, new Set([s.nodes[1].id]))
  assert.equal(workflow.nodes.length, 4)
  assert.equal(ids.length, 1)
})

test('bring to front and send to back reorder the steps', () => {
  const s = sample()
  const first = s.nodes[0].id
  assert.equal(wf.bringToFront(s, new Set([first])).nodes.at(-1).id, first)
  const last = s.nodes[2].id
  assert.equal(wf.sendToBack(s, new Set([last])).nodes[0].id, last)
})

test('a locked step cannot be moved or deleted, and unlocking gives that back', () => {
  const s = sample()
  const id = s.nodes[1].id
  const locked = wf.toggleLock(s, new Set([id]))
  assert.equal(locked.nodes[1].locked, true)
  assert.equal(wf.moveNode(locked, id, 999, 999).nodes[1].x, s.nodes[1].x)
  assert.equal(wf.removeNodes(locked, new Set([id])).nodes.length, 3)
  const open = wf.toggleLock(locked, new Set([id]))
  assert.equal('locked' in open.nodes[1], false)
  assert.equal(wf.removeNodes(open, new Set([id])).nodes.length, 2)
})

test('pasted copies of a locked step are unlocked', () => {
  const s = wf.toggleLock(sample(), new Set([sample().nodes[0].id]))
  const { workflow, ids } = wf.duplicateNodes(s, new Set(s.nodes.map((n) => n.id)))
  assert.ok(workflow.nodes.filter((n) => ids.includes(n.id)).every((n) => !n.locked))
})

test('agent, review and llm steps start with no model of their own', () => {
  for (const kind of ['agent', 'review', 'llm']) {
    const n = wf.newNode(kind, 0, 0)
    assert.equal(n.fields.provider, '')
    assert.equal(n.fields.model, '')
  }
})

test('provider marks: the provider for its group, the maker for each model', () => {
  assert.equal(providers.providerBrand('openai-codex'), 'openai')
  assert.equal(providers.providerBrand('anthropic'), 'anthropic')
  assert.equal(providers.providerBrand('nous'), 'nous')
  assert.equal(providers.providerBrand('ollama'), 'ollama')
  assert.equal(providers.providerBrand('something-new'), undefined)
  assert.equal(providers.modelBrand('openrouter', 'anthropic/claude-sonnet-5'), 'anthropic')
  assert.equal(providers.modelBrand('nous', 'openai/gpt-5.5'), 'openai')
  assert.equal(providers.modelBrand('ollama', 'qwen2.5:3b'), 'qwen')
  assert.equal(providers.modelBrand('openrouter', 'x-ai/grok-5'), 'xai')
  assert.equal(providers.modelBrand('openai-codex', 'gpt-5.5'), 'openai')
  assert.equal(providers.modelBrand('custom', 'mystery'), undefined)
  assert.equal(providers.shortModelName('openai/gpt-5.5'), 'gpt-5.5')
})

test('every mark the pickers can ask for exists', async () => {
  const { LOGOS } = await import('../src/lib/providerLogoData.ts')
  for (const p of ['openai', 'anthropic', 'gemini', 'xai', 'openrouter', 'nous', 'ollama', 'qwen', 'meta', 'mistral', 'deepseek', 'bfl']) {
    assert.ok(LOGOS[p]?.startsWith('<svg'), p)
  }
})
