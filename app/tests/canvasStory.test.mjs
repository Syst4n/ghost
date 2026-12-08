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

const { canvasNote, withoutCanvas, actionCounts, actionKind, gist, nodeStory, taskStory, taskNow } = await import('../src/lib/canvasStory.ts')
const { roundedPath, pathLength } = await import('../src/lib/canvasLayout.ts')
const { splitCards } = await import('../src/lib/cards.ts')

const reply = 'Three plans found.\n\n```canvas\ndoing: Comparing plans\nresult: The 9 USD plan fits best\nchart: bar\ntitle: Price per month\nlabels: Free, Basic, Pro\nvalues: 0, 9, 29\nunit: USD\n```'

test('canvas block: doing, result and a bar chart; JSON works too', () => {
  const note = canvasNote(reply)
  assert.equal(note.doing, 'Comparing plans')
  assert.equal(note.result, 'The 9 USD plan fits best')
  assert.deepEqual(note.chart, { type: 'bar', title: 'Price per month', labels: ['Free', 'Basic', 'Pro'], values: [0, 9, 29], unit: 'USD' })
  const json = canvasNote('```canvas\n{"result": "Done", "chart": {"type": "pie", "labels": ["A", "B"], "values": [3, 1]}}\n```')
  assert.equal(json.result, 'Done')
  assert.equal(json.chart.type, 'pie')
  assert.deepEqual(canvasNote('```canvas\nchart: progress\nvalues: 3, 5\n```').chart.values, [3, 5])
  assert.equal(canvasNote('no block here'), undefined)
})

test('canvas block never shows in the chat, other cards still work', () => {
  assert.equal(withoutCanvas(reply), 'Three plans found.')
  const split = splitCards(reply)
  assert.equal(split.body, 'Three plans found.')
  assert.equal(split.cards.length, 0)
  const both = splitCards('Here.\n```music\ntitle: Good News\nartist: Mac Miller\n```\n```canvas\nresult: Picked a song\n```')
  assert.equal(both.body, 'Here.')
  assert.equal(both.cards.length, 1)
})

test('actions are counted by kind, from the tool name or the step words', () => {
  const events = [
    { id: '1', kind: 'step', text: 'Searching: lofi', tool: 'web_search' },
    { id: '2', kind: 'step', text: 'Searching: beats', tool: 'web_search' },
    { id: '3', kind: 'step', text: 'Opening example.com', tool: 'browser_navigate' },
    { id: '4', kind: 'step', text: 'Reading files', tool: 'read_file' },
    { id: '5', kind: 'reply', text: 'ok' },
  ]
  assert.deepEqual(actionCounts(events).map((a) => a.label), ['2 searches', '1 page', '1 file'])
  assert.equal(actionKind({ text: 'Searching: x' }), 'search')
  assert.equal(actionKind({ text: 'Opening zara.com' }), 'web')
})

test('a bot\'s story: doing while it works, its result once done', () => {
  const working = { key: 'a', profile: 'a', depth: 0, state: 'working', steps: 1, now: 'Searching: lofi', events: [{ id: '1', kind: 'step', text: 'Searching: lofi', tool: 'web_search', state: 'running', ts: 10 }] }
  assert.equal(nodeStory(working).doing, 'Searching: lofi')
  assert.equal(nodeStory(working).result, undefined)
  const done = { ...working, state: 'done', events: [...working.events, { id: '2', kind: 'reply', text: '**Found it.** The [best one](https://x.y) is at C:\\Users\\me\\a.txt here.', state: 'done', ts: 20 }] }
  assert.equal(nodeStory(done).result, 'Found it. The best one is at here.')
  assert.equal(gist('- one\n- two'), 'one two')
})

test('task story and now: lead result, a teammate\'s chart, someone waiting on you first', () => {
  const lead = { key: 'lead', profile: 'lead', depth: 0, state: 'done', steps: 0, events: [{ id: 'r', kind: 'reply', text: 'All set.', state: 'done', ts: 30 }] }
  const mate = { key: 'lead>mate', profile: 'mate', parent: 'lead', depth: 1, state: 'done', steps: 1, events: [
    { id: 's', kind: 'step', text: 'Searching: x', tool: 'web_search', state: 'done', ts: 10 },
    { id: 'm', kind: 'reply', text: reply, state: 'done', ts: 20 }] }
  const task = { id: 't', title: 'T', lead: 'lead', origin: 'you', asked: 'x', startedAt: 1, updatedAt: 30, state: 'done', nodes: [lead, mate], links: [], steps: 1, color: '#9B6BFF' }
  const story = taskStory(task)
  assert.equal(story.by, 'lead')
  assert.equal(story.result, 'All set.')
  assert.equal(story.chart.type, 'bar')
  assert.equal(taskNow(task).node.profile, 'mate')
  const asking = { ...mate, state: 'needs-you', events: [...mate.events, { id: 'a', kind: 'approval', text: 'Pay 9 USD', state: 'running', ts: 25 }] }
  const now = taskNow({ ...task, state: 'needs-you', nodes: [lead, asking] })
  assert.equal(now.kind, 'needs-you')
  assert.equal(now.text, 'Pay 9 USD')
})

test('wires: rounded corners, and the length the pulse runs along', () => {
  const pts = [[0, 0], [0, 50], [100, 50], [100, 100]]
  const d = roundedPath(pts, 16)
  assert.match(d, /^M0\.0 0\.0 L0\.0 34\.0 Q0\.0 50\.0 16\.0 50\.0/)
  const straight = 50 + 100 + 50
  const len = pathLength(pts, 16)
  assert.ok(len < straight && len > straight - 20, `length ${len}`)
  assert.equal(pathLength([[0, 0], [0, 80]], 16), 80)
  assert.equal(roundedPath([[0, 0], [0, 80]], 16), 'M0.0 0.0 L0.0 80.0')
})
