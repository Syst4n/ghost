import assert from 'node:assert/strict'
import { test } from 'node:test'

const { splitAbout, joinAbout, doubledFacts, factsToSave, loadAbout, saveAbout } = await import('../src/lib/ownerAbout.ts')
const { groupPages } = await import('../src/lib/knowledge.ts')

/** A stand-in for the hub's two routes. */
function hub(profile, facts) {
  const state = { profile, facts, fail: '', writes: [] }
  const rest = async (path, body) => {
    if (path === state.fail) throw new Error('unreachable')
    if (body) state.writes.push(path)
    if (path === '/api/owner-profile') {
      if (body) state.profile = body.text.trim()
      return { text: state.profile, max: 40000 }
    }
    if (body) state.facts = body.facts
    return { facts: state.facts }
  }
  return { state, rest }
}
const PAGE = '# Sam\n\n## About me\n- I work from home.\n\n### Smaller\n- Left-handed.\n\n## Projects\n- A player.'

test('a page splits into parts and goes back together unchanged', () => {
  const { head, parts } = splitAbout(PAGE)
  assert.equal(head, '# Sam')
  assert.deepEqual(parts.map((p) => p.title), ['About me', 'Projects'])
  assert.equal(joinAbout(head, parts), PAGE)
  const plain = splitAbout('Just text, no headings.')
  assert.equal(joinAbout(plain.head, plain.parts), 'Just text, no headings.')
  assert.equal(joinAbout('# Sam', []), '')
})

test('a fact said twice is marked, two different ones are not', () => {
  const facts = ['They live in Leeds. Their time zone is Europe/London.', 'They live in Leeds (Park Row). Their time zone is Europe/London.', 'They have a dog called Milo.', 'I work from home.']
  assert.deepEqual(doubledFacts(facts, splitAbout(PAGE).parts), [1, 3])
})

test('saving writes only what changed, and keeps a fact a bot added meanwhile', async () => {
  const { state, rest } = hub(PAGE, ['Their name is Sam.', 'They work from home.'])
  const about = await loadAbout(rest)
  await saveAbout(rest, about, about.parts, about.facts)
  assert.deepEqual(state.writes, [])
  state.facts = [...state.facts, 'They have a dog.']
  const after = await saveAbout(rest, about, about.parts, ['Their name is Sam.'])
  assert.deepEqual(state.facts, ['Their name is Sam.', 'They have a dog.'])
  assert.deepEqual(after.facts, state.facts)
  assert.deepEqual(state.writes, ['/api/owner-facts'])
  assert.equal(state.profile, PAGE)
  assert.deepEqual(factsToSave(['A'], ['A'], ['a better']), ['a better'])
})

test('a failed read gives nothing to save over', async () => {
  const { state, rest } = hub('About me', ['x'])
  state.fail = '/api/owner-facts'
  await assert.rejects(loadAbout(rest))
})

test('pages stand in groups, without the map and the page about you', () => {
  const p = (name, title, lines = 3) => ({ name, title, lines, updated: 0, path: '' })
  const pages = [p('index.md', 'Index'), p('profile.md', 'Me'), p('work.md', 'Work'), p('travel.md', 'Travel'), p('home.md', 'Home'), p('bot-team.md', 'Bot team'), p('bot-ghost.md', 'What Ghost has learned'), p('family.md', 'Family', 0)]
  const seen = Object.fromEntries(groupPages(pages).map((g) => [g.id, g.pages.map((x) => x.title)]))
  assert.deepEqual(seen, { life: ['Home', 'Travel'], work: ['Work'], team: ['Bot team'], bots: ['Ghost'], empty: ['Family'] })
  assert.deepEqual(groupPages(pages, 'trav').map((g) => g.id), ['life'])
})
