import assert from 'node:assert/strict'
import { test } from 'node:test'

const { mergeAbout, keptFacts, loadAbout, saveAbout } = await import('../src/lib/ownerAbout.ts')

/** A stand-in for the hub's two routes. */
function hub(profile, facts) {
  const state = { profile, facts, fail: '' }
  const rest = async (path, body) => {
    if (path === state.fail) throw new Error('unreachable')
    if (path === '/api/owner-profile') {
      if (body) state.profile = body.text.trim()
      return { text: state.profile, max: 40000 }
    }
    if (body) state.facts = body.facts
    return { facts: state.facts }
  }
  return { state, rest }
}

test('one text holds the profile and the facts it does not already say', () => {
  assert.equal(mergeAbout('About me\n- They work from home.', ['They work from home.', 'Their name is Sam.']),
    'About me\n- They work from home.\n\n- Their name is Sam.')
  assert.equal(mergeAbout('', ['Their name is Sam.']), '- Their name is Sam.')
  assert.equal(mergeAbout('Only a profile', []), 'Only a profile')
})

test('saving without edits keeps every fact and writes them into the profile', async () => {
  const { state, rest } = hub('About me', ['Their name is Sam.'])
  const about = await loadAbout(rest)
  await saveAbout(rest, about.text, about.facts)
  assert.deepEqual(state.facts, ['Their name is Sam.'])
  assert.match(state.profile, /About me[\s\S]*Their name is Sam\./)
  assert.equal((await loadAbout(rest)).text, about.text)
})

test('a removed line stops being a fact, and one a bot added meanwhile stays', async () => {
  const { state, rest } = hub('', ['Their name is Sam.', 'They work from home.'])
  const about = await loadAbout(rest)
  state.facts = [...state.facts, 'They have a dog.']
  const after = await saveAbout(rest, '- Their name is Sam.', about.facts)
  assert.deepEqual(state.facts, ['Their name is Sam.', 'They have a dog.'])
  assert.equal(after.text, '- Their name is Sam.\n\n- They have a dog.')
  assert.deepEqual(keptFacts(['A'], ['A'], ''), [])
})

test('a failed read gives no text to save over', async () => {
  const { state, rest } = hub('About me', ['x'])
  state.fail = '/api/owner-facts'
  await assert.rejects(loadAbout(rest))
})
