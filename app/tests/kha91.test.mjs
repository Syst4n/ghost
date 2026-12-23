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

// Live task status on working rows (KHA-91 follow-up): clock, progress, and the line after a reload.
const { liveLineOf } = await import('../src/lib/chat.ts')
const { workingStatus, elapsedText } = await import('../src/lib/tasks.ts')

test('a working row shows its progress and how long it has run', () => {
  assert.equal(elapsedText(12.7), '12s')
  assert.equal(elapsedText(185), '3m')
  assert.equal(elapsedText(3900), '1h 5m')
  assert.equal(elapsedText(7200), '2h')
  const chat = { ...empty(), status: 'thinking', thinking: true, items: [{ id: 'u1', kind: 'user', text: 'Find flights', ts: 1000 }],
    todos: [{ text: 'a', status: 'completed' }, { text: 'b', status: 'in_progress' }, { text: 'c', status: 'pending' }, { text: 'd', status: 'cancelled' }] }
  const task = taskOf(chat, 0, true)
  assert.equal(task.startedAt, 1000)
  assert.deepEqual(task.progress, { done: 1, total: 3 })
  assert.equal(workingStatus(task, 1180), '1 of 3 · 3m')
  // Two steps are not a plan; only the clock shows.
  assert.equal(workingStatus(taskOf({ ...chat, todos: chat.todos.slice(0, 2) }, 0, true), 1030), '30s')
  // An answered task has no clock.
  assert.equal(taskOf({ ...chat, status: 'idle', thinking: false, todos: undefined, items: [...chat.items, { id: 'a1', kind: 'assistant', text: 'Done.' }] }, 0, true).startedAt, undefined)
})

test('the line is read back from the turn after a reload', () => {
  const user = { id: 'u1', kind: 'user', text: 'Find flights' }
  assert.equal(liveLineOf([user]), '')
  assert.equal(liveLineOf([user, { id: 't1', kind: 'tool', callId: 'c', name: 'web_search', args: { query: 'kaunas riga' }, status: 'done' }]), 'Searching: kaunas riga…')
  assert.equal(liveLineOf([user, { id: 't1', kind: 'tool', callId: 'c', name: 'browser_navigate', args: {}, status: 'running', label: 'Open the airport board' }]), 'Open the airport board…')
  assert.equal(liveLineOf([user, { id: 'a1', kind: 'assistant', text: "I'll ask Connor now. Then compare.", interim: true }]), "I'll ask Connor now…")
  assert.equal(liveLineOf([user, { id: 'a1', kind: 'assistant', text: 'Here are' }]), 'Writing the answer…')
  // Nothing from an earlier request.
  assert.equal(liveLineOf([{ id: 't0', kind: 'tool', callId: 'c', name: 'web_search', args: {}, status: 'done' }, user]), '')
})

// The lock screen showed "2446\\.79|2,446\\.79|PS5…" (Owner, 22 Dec 2026): the raw input of a file search.
test('a step never shows its raw input as the live line', () => {
  const line = (tool_name, context, args) => run(empty(), [['message.start', {}], ['tool.start', { tool_name, tool_call_id: 'c1', context, args }]]).liveLine
  assert.equal(line('search_files', '2446\\.79|2,446\\.79|PS5', { pattern: '2446\\.79|2,446\\.79|PS5' }), 'Searching files…')
  assert.equal(line('search_files', '2446\\.79|2,446\\.79|PS5', undefined), 'Searching files…')
  assert.equal(line('terminal', 'python3 -c "print(1)"', { command: 'python3 -c "print(1)"' }), 'Running python3…')
  assert.equal(line('terminal', 'git status now please', undefined), 'Running a command…')
  assert.equal(line('browser_click', '@e12', { ref: '@e12' }), 'Clicking on the page…')
  assert.equal(line('web_search', 'flights Kaunas Riga', undefined), 'Searching: flights Kaunas Riga…')
  assert.equal(line('terminal', 'Read the departures board', {}), 'Read the departures board…')
  assert.equal(liveLineOf([{ id: 't', kind: 'tool', callId: 'c', name: 'search_files', args: {}, label: '2446\\.79|PS5', status: 'running' }]), 'Searching files…')
})
