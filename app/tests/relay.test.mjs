import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

// Use the same extensionless TypeScript imports as the app.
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

const { applyEvent, foldRelays, groupSteps, itemsFromHistory, mergeInterim, previewDetailsOf } = await import('../src/lib/chat.ts')
const { relayLines } = await import('../src/lib/relay.ts')

const user = (content, timestamp, display_kind) => ({ role: 'user', content, timestamp, display_kind })
const assistant = (content, timestamp) => ({ role: 'assistant', content, timestamp })
const send = (target, message, timestamp, id) => [
  { ...assistant('', timestamp), tool_calls: [{ id, function: { name: 'message_agent', arguments: JSON.stringify({ target, message }) } }] },
  { role: 'tool', tool_call_id: id, content: JSON.stringify({ status: 'queued', to: `@${target}`, delivery_id: id, process_id: `proc_${id}` }) },
]
const completion = (id, result, timestamp) => user(
  `[IMPORTANT: Background process proc_${id} completed normally (exit code 0).\r\nOutput:\r\n${JSON.stringify({ ...result, delivery_id: id })}\r\n]\n\n[INTERNAL NOTIFICATION]`,
  timestamp, 'process_complete',
)
const replies = (items) => foldRelays(items).filter((item) => item.kind === 'assistant').map((item) => item.text)

test('queued replies are scoped by delivery ID and survive silent wake turns', () => {
  const history = itemsFromHistory([
    ...send('specialist', 'Check the devices', 10, 'one'),
    ...send('ghost', 'Check the order', 11, 'two'),
    assistant('I’ve asked both teammates.', 12),
    completion('two', { outcome: '@ghost answered.', reply: 'Done {with details}.', status: 'settled' }, 13),
    completion('one', { outcome: '@specialist answered.', reply: 'Done {with details}.', status: 'settled' }, 14),
    completion('one', { reply: 'Done {with details}.', status: 'settled' }, 15),
    assistant('[SILENT]', 16),
    completion('unrelated', { reply: 'Other process output.' }, 17),
  ])
  assert.deepEqual(history.filter((i) => i.kind === 'incoming').map((i) => i.from), ['ghost', 'specialist'])
  assert.deepEqual(replies(history), ['I’ve asked both teammates.', 'Done {with details}.', 'Done {with details}.'])
  assert.equal(history.filter((i) => i.kind === 'meta' && i.text === 'Background task finished').length, 1)
})

test('the recipient shows only the final result and the thread keeps one copy per exchange', () => {
  const request = 'Check the devices.'
  const answer = 'The commands were sent. Hardware confirmation is pending.'
  const sender = itemsFromHistory([1, 2].flatMap((n) => [
    ...send('specialist', request, n * 10, String(n)), completion(String(n), { reply: answer }, n * 10 + 3),
  ]))
  const recipient = mergeInterim(itemsFromHistory([1, 2].flatMap((n) => [
    user(`Message from Coordinator (@coordinator): ${request}\n\nReply needed: Confirm the result.`, n * 10 + 1, 'internal_notification'),
    assistant(answer, n * 10 + 2),
  ])), [{ ts: 11.5, text: 'Checking now.' }])
  assert.deepEqual(replies(recipient), [answer, answer])
  assert.deepEqual(previewDetailsOf({ status: 'idle', items: recipient }), { text: answer, ts: 22 })
  assert.deepEqual(foldRelays(recipient).filter((i) => i.variant === 'relay-thread').map((i) => i.count), [2, 2])
  assert.deepEqual(relayLines('coordinator', 'specialist', { coordinator: { items: sender }, specialist: { items: recipient } }, 'coordinator')
    .map((line) => line.from), ['coordinator', 'specialist', 'coordinator', 'specialist'])
})

test('private relay results stay in their thread and delivery failures appear in chat', () => {
  const instruction = 'Make the internal note. Do not message Owner about this.'
  const sender = itemsFromHistory([
    ...send('specialist', instruction, 10, 'private'),
    completion('private', { reply: 'Internal note is ready.' }, 12),
    ...send('ghost', 'Check the order.', 13, 'failure'),
    completion('failure', { status: 'failed', error: 'Recipient offline' }, 15),
  ])
  const recipient = itemsFromHistory([
    user(`Message from Coordinator (@coordinator): ${instruction}`, 11, 'internal_notification'),
    assistant('Internal note is ready.', 12),
    user('What is the status?', 17),
    assistant('Here is the status.', 18),
  ])
  assert.deepEqual(replies(sender), [])
  assert.deepEqual(replies(recipient), ['Here is the status.'])
  assert(foldRelays(sender).some((item) => item.kind === 'error' && item.text.includes('@ghost')))
  assert(relayLines('coordinator', 'specialist', { coordinator: { items: sender }, specialist: { items: recipient } })
    .some((line) => line.text === 'Internal note is ready.'))
})

test('live tool completions record delivery IDs for a later result', () => {
  let chat = { profile: 'coordinator', loaded: true, items: [], status: 'idle', thinking: false, deliveries: {} }
  const event = (type, payload) => { chat = applyEvent(chat, { type, payload }) }
  event('tool.start', { tool_name: 'message_agent', tool_call_id: 'call', args: { target: 'specialist', message: 'Check the devices.' } })
  event('tool.complete', { tool_call_id: 'call', result: '{"status":"queued","delivery_id":"one","to":"@specialist"}' })
  event('agent.terminal.output', { chunk: '{"outcome":"@specialist answered.","reply":"Verified.","delivery_id":"one"}' })
  assert.deepEqual(replies(chat.items), ['Verified.'])
})


test('the opening progress and subsequent update stay visible between tool groups', () => {
  const progress = { id: 'opening', kind: 'assistant', text: 'I’ll check.', interim: true }
  const followup = { ...progress, id: 'progress', text: 'I found the manual.' }
  const tool = { id: 'one', kind: 'tool', callId: 'one', name: 'search_files', status: 'done' }
  const final = { id: 'final', kind: 'assistant', text: 'Here is the answer.' }
  const rows = groupSteps([progress, tool, followup, { ...tool, id: 'two', callId: 'two' }, final])
  assert.deepEqual(rows.map((r) => r.kind), ['assistant', 'tools', 'assistant', 'tools', 'assistant'])
  assert.equal(rows[0], progress)
  assert.equal(rows[2], followup)
  assert.equal(rows[4], final)
})
