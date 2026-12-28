import assert from 'node:assert/strict'
import { test } from 'node:test'

const { routerHome, routineWhen } = await import('../src/lib/routerHome.ts')

const bots = [
  { profile: 'atlas', name: 'Atlas', hidden: false, preview: null },
  { profile: 'pico', name: 'Pico Bot', hidden: false, preview: 'Three hotels near Termini under €150' },
  { profile: 'lumen', name: 'Lumen', hidden: false, preview: null },
  { profile: 'gone', name: 'Gone', hidden: true, preview: null },
]
const now = new Date(2026, 11, 20, 9, 30)
const nowS = now.getTime() / 1000
const task = (over) => ({ profile: 'atlas', chatKey: 'atlas~t1', key: 'k1', state: 'answered', request: 'Find skin photos', from: '',
  answer: '', ts: nowS - 60, turn: [], asks: [], pending: 0, questions: [], ...over })

test('with nothing going on it greets by time of day and fills the rows with asks', () => {
  const home = routerHome({ bots, tasks: [], now, pick: 0 })
  assert.equal(home.title, 'What’s first today?')
  assert.equal(home.sub, undefined)
  assert.equal(home.suggestions.length, 3)
  assert.ok(home.suggestions.every((s) => s.tone === 'idea' && s.action.kind === 'send'))
  // Another visit starts with another line; one of them is still the old question.
  assert.equal(routerHome({ bots, tasks: [], now, pick: 0.5 }).title, 'Who should I put to work?')
  assert.equal(routerHome({ bots, tasks: [], now: new Date(2026, 11, 20, 23, 0), pick: 0.9 }).title, 'Anything for the morning?')
})

test('what waits on you comes first, in the headline and the rows', () => {
  const tasks = [
    task({ key: 'a', chatKey: 'atlas~a', state: 'approval', request: 'Pay the water bill' }),
    task({ key: 'w', chatKey: 'pico~w', profile: 'pico', state: 'working', request: 'Hotels near Termini' }),
  ]
  const home = routerHome({ bots, tasks, now })
  assert.equal(home.title, 'Atlas needs your OK')
  assert.equal(home.sub, 'Pico is on it')
  assert.deepEqual(home.suggestions[0], { id: 'needs-a', text: 'Pay the water bill', tone: 'needs', profile: 'atlas',
    detail: 'Atlas needs your OK', action: { kind: 'open', chatKey: 'atlas~a', profile: 'atlas' } })
  // A chat the page already shows as a card isn't repeated.
  assert.equal(routerHome({ bots, tasks, now, shown: new Set(['atlas~a']) }).suggestions.some((s) => s.tone === 'needs'), false)
})

test('archived, ended and hidden bots stay out; several bots at work are counted', () => {
  const tasks = [
    task({ key: 'x', chatKey: 'atlas~x', state: 'question' }),
    task({ key: 'y', chatKey: 'atlas~y', state: 'approval', done: true }),
    task({ key: 'z', chatKey: 'gone~z', profile: 'gone', state: 'approval' }),
    task({ key: 'w1', chatKey: 'pico~1', profile: 'pico', state: 'working' }),
    task({ key: 'w2', chatKey: 'lumen~2', profile: 'lumen', state: 'working' }),
  ]
  const home = routerHome({ bots, tasks, now, hidden: new Set(['x']) })
  assert.equal(home.title, '2 bots are at work')
  assert.ok(home.suggestions.some((s) => s.action.kind === 'send' && s.action.text === 'What is everyone doing?'))
  assert.equal(home.suggestions.some((s) => s.tone === 'needs'), false)
})

test('fresh answers and unread replies show to read; old answers do not', () => {
  const tasks = [task({ key: 'n', chatKey: 'atlas~n', ts: nowS - 600 }), task({ key: 'o', chatKey: 'atlas~o', ts: nowS - 3 * 86400 })]
  const home = routerHome({ bots, tasks, now, unread: { pico: true } })
  assert.equal(home.title, '2 answers are in')
  const [first, second] = home.suggestions
  assert.equal(first.id, 'answer-n')
  assert.equal(second.text, 'Three hotels near Termini under €150')
  assert.equal(second.detail, 'Pico replied')
  assert.deepEqual(second.action, { kind: 'open', chatKey: 'pico', profile: 'pico' })
})

test('a routine due soon is a row, and the headline when nothing else is going on', () => {
  const routines = [
    { profile: 'lumen', routine: { id: 'r1', name: 'Lights off', enabled: true, next: '2026-12-20T10:15:00' } },
    { profile: 'lumen', routine: { id: 'r2', name: 'Off one', enabled: false, next: '2026-12-20T09:45:00' } },
    { profile: 'atlas', routine: { id: 'r3', name: 'Far away', enabled: true, next: '2026-12-25T09:00:00' } },
  ]
  const home = routerHome({ bots, tasks: [], now, routines })
  assert.equal(home.title, 'Next up: Lights off')
  assert.equal(home.suggestions[0].detail, 'Lumen · in 45 min')
  assert.deepEqual(home.suggestions[0].action, { kind: 'routine', profile: 'lumen', id: 'r1' })
})

test('routine times read as today, tomorrow or a date', () => {
  assert.equal(routineWhen('2026-12-20T21:00:00', now).text, 'today at 9:00 PM')
  assert.equal(routineWhen('2026-12-21T07:05:00', now).text, 'tomorrow at 7:05 AM')
  assert.equal(routineWhen('2026-12-24T12:00:00', now).text, '24/12 at 12:00 PM')
  assert.equal(routineWhen('', now), undefined)
})
