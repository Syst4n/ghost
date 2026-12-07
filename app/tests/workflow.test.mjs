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

const { applyEvent, itemsFromHistory } = await import('../src/lib/chat.ts')
const { buildTasks, taskTitle, tasksByBot, latestEvents, TASK_COLORS } = await import('../src/lib/workflow.ts')
const { layoutCanvas, scatter } = await import('../src/lib/canvasLayout.ts')

const user = (content, timestamp, display_kind) => ({ role: 'user', content, timestamp, display_kind })
const assistant = (content, timestamp, extra = {}) => ({ role: 'assistant', content, timestamp, ...extra })
const call = (id, name, args, timestamp) => assistant('', timestamp, { tool_calls: [{ id, function: { name, arguments: JSON.stringify(args) } }] })
const result = (id, content, timestamp) => ({ role: 'tool', tool_call_id: id, content, timestamp })
const send = (target, message, timestamp, id) => [
  call(id, 'message_agent', { target, message }, timestamp),
  result(id, JSON.stringify({ status: 'queued', to: `@${target}`, delivery_id: id, process_id: `proc_${id}` }), timestamp),
]
const completion = (id, res, timestamp) => user(
  `[IMPORTANT: Background process proc_${id} completed normally (exit code 0).\r\nOutput:\r\n${JSON.stringify({ ...res, delivery_id: id })}\r\n]\n\n[INTERNAL NOTIFICATION]`,
  timestamp, 'process_complete',
)
const chat = (profile, rows, extra = {}) => ({ profile, loaded: true, status: 'idle', thinking: false, deliveries: {}, items: itemsFromHistory(rows), ...extra })
const bots = ['maestro', 'riff', 'atlas', 'sage', 'echo'].map((profile) => ({ profile, name: profile[0].toUpperCase() + profile.slice(1) }))
const NOW = 100_000

test('a hand-off with its answer is one finished task with the teammate under the lead', () => {
  const chats = {
    maestro: chat('maestro', [
      user('Can you build me a music app with a lyrics page?', NOW - 600),
      ...send('riff', 'Write the hook for the app intro.', NOW - 590, 'd1'),
      assistant('Riff is on the hook.', NOW - 588),
      completion('d1', { reply: 'Hook: "Turn it up".', status: 'settled' }, NOW - 500),
      assistant('Riff wrote the hook: "Turn it up".', NOW - 495),
    ]),
    riff: chat('riff', [
      user('Message from Maestro (@maestro): Write the hook for the app intro.', NOW - 585, 'internal_notification'),
      call('w1', 'web_search', { query: 'catchy app hooks' }, NOW - 580),
      result('w1', '3 results', NOW - 570),
      assistant('Hook: "Turn it up".', NOW - 505),
    ]),
  }
  const tasks = buildTasks(bots, chats, NOW)
  assert.equal(tasks.length, 1)
  const [task] = tasks
  assert.equal(task.lead, 'maestro')
  assert.equal(task.title, 'Build me a music app…')
  assert.equal(task.state, 'done')
  assert.deepEqual(task.nodes.map((n) => n.key), ['maestro', 'maestro>riff'])
  assert.equal(task.links[0].state, 'answered')
  assert.equal(task.links[0].reply, 'Hook: "Turn it up".')
  const riff = task.nodes[1]
  assert.equal(riff.steps, 1)
  assert.deepEqual(riff.events.map((e) => e.kind), ['received', 'step', 'reply'])
  assert.equal(riff.events[1].text, 'Searching: catchy app hooks')
  assert.match(riff.events[1].input, /catchy app hooks/)
  assert.equal(riff.events[1].output, '3 results')
  assert.ok(TASK_COLORS.includes(task.color))
})

test('a teammate that finished but whose answer never reached the lead does not keep the task waiting', () => {
  const T = NOW + 50000
  const chats = (at) => buildTasks(bots, {
    maestro: chat('maestro', [user('Lights to gaming mode', T - 300), ...send('sage', 'Set the lights to gaming mode.', T - 299, 'l1'), assistant('Sage is on the lights.', T - 298)]),
    sage: chat('sage', [user('Message from Maestro (@maestro): Set the lights to gaming mode.', T - 297, 'internal_notification'), assistant('Lights are on gaming mode.', T - 290)]),
  }, at)
  let [task] = chats(T - 250)
  assert.equal(task.state, 'waiting')
  assert.equal(task.links[0].flow, 'up')
  ;[task] = chats(T)
  assert.equal(task.state, 'done')
  assert.equal(task.links[0].state, 'answered')
  assert.equal(task.links[0].reply, 'Lights are on gaming mode.')
  assert.equal(task.nodes[0].now, 'Done')
})

test('a plain question with no work is not a task', () => {
  const chats = { echo: chat('echo', [user('What is tomorrow like?', NOW - 100), assistant('A free day.', NOW - 90)]) }
  assert.deepEqual(buildTasks(bots, chats, NOW), [])
})

test('live: the teammate works before its transcript shows the request, and data flows down', () => {
  const T = Date.now() / 1000
  let lead = chat('maestro', [user('Plan the launch party', T - 20)], { status: 'thinking', sessionId: 's' })
  lead = applyEvent(lead, { type: 'tool.start', payload: { tool_name: 'message_agent', tool_call_id: 'c1', args: { target: 'atlas', message: 'Find three venues.' } } })
  lead = applyEvent(lead, { type: 'tool.complete', payload: { tool_call_id: 'c1', result: '{"status":"queued","delivery_id":"x","to":"@atlas"}' } })
  lead = applyEvent(lead, { type: 'message.complete', payload: { text: 'Atlas is finding venues.' } })
  let atlas = chat('atlas', [user('Old question', T - 9000), assistant('Old answer', T - 8990)], { sessionId: 'a' })
  atlas = applyEvent(atlas, { type: 'message.start', payload: {} })
  atlas = applyEvent(atlas, { type: 'tool.start', payload: { tool_name: 'browser_navigate', tool_call_id: 'b1', args: { url: 'https://venues.example.com/list' } } })
  const now = Date.now() / 1000 + 1
  const tasks = buildTasks(bots, { maestro: lead, atlas }, now)
  assert.equal(tasks.length, 1)
  const [task] = tasks
  assert.equal(task.state, 'working')
  assert.deepEqual(task.nodes.map((n) => [n.profile, n.state]), [['maestro', 'waiting'], ['atlas', 'working']])
  assert.equal(task.nodes[0].now, 'Waiting for Atlas')
  assert.equal(task.nodes[1].now, 'Opening venues.example.com')
  assert.equal(task.nodes[1].events[0].kind, 'received')
  assert.equal(task.links[0].state, 'active')
  assert.equal(task.links[0].flow, 'down')
  assert.deepEqual(Object.keys(tasksByBot(tasks)).sort(), ['atlas', 'maestro'])
  assert.ok(latestEvents(task, 3).some((e) => e.node.profile === 'atlas' && e.event.kind === 'step'))
})

test('a branch under a branch: the teammate hands part on', () => {
  const chats = {
    maestro: chat('maestro', [user('Build the app', NOW - 300), ...send('riff', 'Do the words', NOW - 299, 'a')]),
    riff: chat('riff', [
      user('Message from Maestro (@maestro): Do the words', NOW - 298, 'internal_notification'),
      ...send('sage', 'Check the grammar', NOW - 297, 'b'),
      assistant('Words done.', NOW - 200),
    ]),
    sage: chat('sage', [user('Message from Riff (@riff): Check the grammar', NOW - 296, 'internal_notification'), assistant('Fine.', NOW - 250)]),
  }
  const [task] = buildTasks(bots, chats, NOW)
  assert.deepEqual(task.nodes.map((n) => [n.key, n.depth]), [['maestro', 0], ['maestro>riff', 1], ['maestro>riff>sage', 2]])
  assert.equal(buildTasks(bots, chats, NOW).length, 1, 'teammate turns never show as tasks of their own')
})

test('running tasks never share a colour', () => {
  const chats = {}
  for (const [i, p] of ['maestro', 'riff', 'atlas', 'sage', 'echo'].entries()) {
    chats[p] = chat(p, [user(`Task number ${i}`, NOW - 50 + i), call(`t${i}`, 'web_search', { query: 'x' }, NOW - 40 + i)], { status: 'thinking' })
  }
  const tasks = buildTasks(bots, chats, NOW)
  assert.equal(tasks.length, 5)
  assert.equal(new Set(tasks.map((t) => t.color)).size, 5)
})

test('the first running task is purple, the next yellow, and a task keeps its colour when an older one ends', () => {
  const T = NOW + 100000
  const a = chat('riff', [user('First job here', T - 50), call('a1', 'web_search', { query: 'x' }, T - 49)], { status: 'thinking' })
  const b = chat('sage', [user('Second job here', T - 40), call('b1', 'web_search', { query: 'y' }, T - 39)], { status: 'thinking' })
  let tasks = buildTasks(bots, { riff: a, sage: b }, T)
  const color = (title) => tasks.find((t) => t.asked === title).color
  assert.equal(color('First job here'), TASK_COLORS[0])
  assert.equal(color('Second job here'), TASK_COLORS[1])
  tasks = buildTasks(bots, { riff: { ...a, status: 'idle' }, sage: b }, T)
  assert.equal(color('Second job here'), TASK_COLORS[1])
})

test('a teammate that started before its chat shows the request does not wake its old task', () => {
  const T = Date.now() / 1000
  const old = [user('Send me the summary from @atlas', T - 7000), ...send('atlas', 'Send the summary.', T - 6999, 'old'),
    completion('old', { reply: 'Here it is.', status: 'settled' }, T - 6990), assistant('Here is the summary.', T - 6989)]
  let lead = chat('maestro', [...old, user('Build a music app', T - 5), ...send('atlas', 'Research music APIs.', T - 4, 'new')])
  const atlasRows = [{ role: 'user', display_kind: 'internal_notification', text: 'Message from Maestro (@maestro): Send the summary.', timestamp: T - 6998 }, assistant('Sent it.', T - 6995)]
  const atlas = chat('atlas', atlasRows, { status: 'thinking', foreignTurn: true })
  const tasks = buildTasks(bots, { maestro: lead, atlas }, T)
  const oldTask = tasks.find((t) => t.asked.startsWith('Send me the summary'))
  const newTask = tasks.find((t) => t.asked === 'Build a music app')
  assert.equal(oldTask.state, 'done')
  assert.equal(newTask.state, 'working')
  assert.deepEqual(newTask.nodes.map((n) => [n.profile, n.state]), [['maestro', 'waiting'], ['atlas', 'working']])
})

test('task names', () => {
  assert.equal(taskTitle('Hey, can you build a music app for me'), 'Build a music app for me')
  assert.equal(taskTitle('@riff please write the hook. Then send it'), 'Write the hook')
  assert.equal(taskTitle('I need you to find flights to Rome next friday under 2000 AED'), 'Find flights to Rome next friday…')
  assert.equal(taskTitle('```code```'), 'Task')
})

test('layout: idle bots dock top-left small, working bots big in a tree; any number of bots fits', () => {
  let lead = chat('maestro', [user('Plan the launch party', NOW - 20), ...send('atlas', 'Find venues', NOW - 19, 'v')], { status: 'thinking' })
  const many = Array.from({ length: 40 }, (_, i) => ({ profile: `b${i}`, name: `B${i}` }))
  const all = [...bots, ...many]
  const tasks = buildTasks(all, { maestro: lead }, NOW)
  const width = 390
  const lay = layoutCanvas({ width, height: 700, bots: all.map((b) => b.profile), tasks })
  const node = (p) => lay.nodes.find((n) => n.profile === p && n.home)
  assert.equal(node('maestro').mode, 'tree')
  assert.equal(node('atlas').mode, 'tree')
  assert.equal(node('echo').mode, 'dock')
  assert.ok(node('echo').size < node('maestro').size / 2)
  assert.ok(node('echo').x < width / 2 && node('echo').y < node('maestro').y)
  for (const n of lay.nodes) assert.ok(n.x >= 0 && n.x + n.size <= width + 0.5, `${n.profile} inside the width`)
  assert.equal(lay.wires.length, 1)
  assert.equal(lay.wires[0].color, tasks[0].color)
  const wide = layoutCanvas({ width: 1440, height: 900, bots: all.map((b) => b.profile), tasks, landscape: true })
  assert.ok(wide.height <= 900)
  const idle = layoutCanvas({ width, height: 700, bots: all.map((b) => b.profile), tasks: [] })
  assert.ok(idle.nodes.every((n) => n.mode === 'float'))
  assert.equal(scatter(all.map((b) => b.profile), width, 700).length, all.length)
})
