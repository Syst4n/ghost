// KHA-91: the live "what it's doing" line under a working thread.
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

const { applyEvent } = await import('../src/lib/chat.ts')
const { asLiveLine, firstSentence, reasoningHeading } = await import('../src/lib/liveLine.ts')
const { taskOf, groupTasks } = await import('../src/lib/tasks.ts')

const empty = (profile = 'dana~t1') => ({ profile, sessionId: 's1', loaded: true, status: 'idle', items: [{ id: 'u1', kind: 'user', text: 'Find flights Kaunas to Riga', ts: 1 }], thinking: false, deliveries: {} })
const run = (chat, events) => events.reduce((c, [type, payload]) => applyEvent(c, { type, session_id: 's1', payload }), chat)

test('a line is one short sentence that ends in an ellipsis', () => {
  assert.equal(asLiveLine('**Reviewing the sources**'), 'Reviewing the sources…')
  assert.equal(asLiveLine('Opening kaunas-airport.lt.'), 'Opening kaunas-airport.lt…')
  assert.equal(asLiveLine(''), '')
  assert.ok(asLiveLine('word '.repeat(40)).length <= 91)
  assert.equal(firstSentence("Let me check the airport's site. Then I'll compare."), "Let me check the airport's site")
  assert.equal(reasoningHeading('**Searching flights**\n\nI looked… **Reviewing the sources and information I found**\n'), 'Reviewing the sources and information I found')
  assert.equal(reasoningHeading('**Half a head'), '')
})

test('the line follows the turn: thinking, reasoning heading, step, commentary, writing, then gone', () => {
  let chat = run(empty(), [['message.start', {}]])
  assert.equal(chat.liveLine, 'Thinking…')
  chat = run(chat, [['reasoning.delta', { text: '**Reviewing the sou' }], ['reasoning.delta', { text: 'rces I found**\n' }]])
  assert.equal(chat.liveLine, 'Reviewing the sources I found…')
  chat = run(chat, [['tool.start', { tool_name: 'web_search', tool_call_id: 'c1', args: { query: 'flights Kaunas Riga' } }]])
  assert.equal(chat.liveLine, 'Searching: flights Kaunas Riga…')
  chat = run(chat, [['tool.start', { tool_name: 'browser_navigate', tool_call_id: 'c2', args: { url: 'https://www.kaunas-airport.lt/en' } }]])
  assert.equal(chat.liveLine, 'Opening kaunas-airport.lt…')
  chat = run(chat, [['tool.start', { tool_name: 'terminal', tool_call_id: 'c3', context: 'Read the departures board', args: {} }]])
  assert.equal(chat.liveLine, 'Read the departures board…')
  chat = run(chat, [['message.interim', { text: 'Comparing the three fares I found. Then the times.' }]])
  assert.equal(chat.liveLine, 'Comparing the three fares I found…')
  chat = run(chat, [['message.delta', { text: 'Here' }]])
  assert.equal(chat.liveLine, 'Writing the answer…')
  chat = run(chat, [['message.complete', { text: 'Here are the flights.' }]])
  assert.equal(chat.liveLine, undefined)
})

test('a working thread carries the line and sits in Working; a finished one has none', () => {
  const working = run(empty(), [['message.start', {}], ['tool.start', { tool_name: 'web_search', tool_call_id: 'c1', args: { query: 'riga hotels' } }]])
  const task = taskOf(working, 0, true)
  assert.equal(task.state, 'working')
  assert.equal(task.live, 'Searching: riga hotels…')
  assert.deepEqual(groupTasks([task]).map((g) => g.section), ['working'])
  const done = run(working, [['message.complete', { text: 'Done.' }]])
  assert.equal(taskOf(done, 0, true).live, undefined)
})

test('a chat that was already running when it loaded says Working', () => {
  const task = taskOf({ ...empty(), status: 'thinking', activity: 'Working' }, 0, true)
  assert.equal(task.live, 'Working…')
})
