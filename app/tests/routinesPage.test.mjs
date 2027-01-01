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

process.env.TZ = 'Europe/Paris'
const p = await import('../src/lib/routinesPage.ts')
const now = new Date('2026-12-25T07:20:00+01:00')
const HOME_ZONE = 120
const row = (x = {}) => ({ id: 'a', profile: 'faro', name: 'Morning briefing', schedule: '0 6 * * *', when: '0 6 * * *', enabled: true, offset: HOME_ZONE, prompt: 'Brief me', ...x })

test('times move to the owner’s clock and back', () => {
  for (const [when, minutes, to] of [
    ['0 6 * * *', -60, '0 5 * * *'], ['30 0 * * 1', -60, '30 23 * * 0'], ['0 23 * * 6', 60, '0 0 * * 0'], ['0 9,21 * * *', -60, '0 8,20 * * *'],
    ['0 0,12 * * *', -60, '0 11,23 * * *'], ['0 0,12 * * 5', -60, null], ['0 0 1 * *', -60, null], ['0 9 1 * *', -60, '0 8 1 * *'],
    ['every 30m', -60, 'every 30m'], ['15 * * * *', -60, '15 * * * *'], ['15 * * * *', 330, null], ['*/5 1 * * *', -60, null],
    ['2026-12-26T00:30', -60, '2026-12-25T23:30'], ['once at 2026-12-01 09:00', -60, '2026-12-01T08:00'], ['0 6 * * *', 0, '0 6 * * *'],
    ['0 8 * * 1-5', 60, '0 9 * * 1-5'], ['0 0 * * 1-5', -60, '0 23 * * 0,1,2,3,4'],
  ]) assert.equal(p.shiftWhen(when, minutes), to, when)
  assert.equal(p.clockShift(HOME_ZONE, now), -60)
  assert.equal(p.clockShift(undefined, now), 0)
})

test('the day buttons and time field read and write the same time', () => {
  assert.deepEqual(p.readWhen('0 5 * * *'), { days: [], time: '05:00' })
  assert.deepEqual(p.readWhen('30 17 * * 1-5'), { days: [1, 2, 3, 4, 5], time: '17:30' })
  assert.equal(p.readWhen('0 9 1 * *'), null)
  assert.equal(p.readWhen('0 9,21 * * *'), null)
  assert.equal(p.writeWhen([5, 1], '7:30'), '30 7 * * 1,5')
  assert.equal(p.writeWhen([0, 1, 2, 3, 4, 5, 6], '07:00'), '0 7 * * *')
  for (const bad of ['', '7', '25:00', '10:75']) assert.equal(p.writeWhen([], bad), null, bad)
})

test('what a row says', () => {
  const say = (x) => p.noteOf(row(x), 'El Faro', now)
  assert.deepEqual(say({ problem: { at: '2026-12-25T06:00:00.123456+02:00', text: 'The computer was asleep or off.', missed: true } }),
    { text: 'Missed today at 05:00. The computer was asleep or off.', tone: 'bad' })
  assert.equal(say({ problem: { text: 'It has not started yet.', missed: false } }).text, 'It has not started yet.')
  assert.equal(say({ running: true, problem: { text: 'x', missed: false } }).text, 'Running now...')
  assert.equal(say({ lastRun: '2026-12-24T19:30:00+02:00' }).text, 'Ran yesterday at 18:30')
  assert.equal(say({ lastRun: '2026-12-25T07:18:00+01:00' }).tone, 'good')
  assert.equal(say({ enabled: false }).text, 'Off for now')
  assert.equal(say({ next: '2026-12-26T06:00:00+02:00' }).text, 'First run tomorrow at 05:00')
  assert.equal(p.sayWhen(p.ownWhen(row(), now).when), 'Every day at 05:00')
  assert.equal(p.sayWhenShort('0 17 * * 0'), 'Sunday 17:00')
})

test('groups: what failed first, and an off one never counts as failed', () => {
  const problem = { text: 'x', missed: false }
  const rows = [row({ id: '1' }), row({ id: '2', problem }), row({ id: '3', enabled: false, problem }), row({ id: '4', problem, running: true })]
  assert.deepEqual(p.groupRoutines(rows).map((g) => [g.name, g.rows.map((r) => r.id)]), [['Needs a look', ['2']], ['On', ['1', '4']], ['Off', ['3']]])
  assert.equal(p.sumLine(rows), '1 failed, 3 on')
})

test('saving sends an unchanged time back as it was, and a new one on the bots’ clock', () => {
  const d = p.draftOf(row(), now)
  assert.equal(d.when, '0 5 * * *')
  assert.deepEqual(p.saveBody({ ...d, name: ' Brief ' }, HOME_ZONE, now).body, { profile: 'faro', id: 'a', name: 'Brief', when: '0 6 * * *', prompt: 'Brief me', model: null })
  assert.equal(p.saveBody({ ...d, when: '0 7 * * *' }, HOME_ZONE, now).body.when, '0 8 * * *')
  assert.deepEqual([p.saveBody({ ...d, profile: 'recall' }, HOME_ZONE, now).body].map((b) => [b.profile, b.to]), [['faro', 'recall']])
  const odd = p.draftOf(row({ when: '0 0 1 * *' }), now)
  assert.equal(odd.theirClock, true)
  assert.equal(p.saveBody(odd, HOME_ZONE, now).body.when, '0 0 1 * *')
  const fresh = p.draftFrom({ name: 'Quiz', prompt: 'Quiz me', when: '0 17 * * 5', profile: 'recall', why: '', model: null, same: null })
  assert.deepEqual(p.saveBody(fresh, HOME_ZONE, now).body, { profile: 'recall', name: 'Quiz', when: '0 18 * * 5', prompt: 'Quiz me', model: null })
  assert.ok(p.saveBody({ ...fresh, when: '' }, HOME_ZONE, now).missing)
})

test('an older list never undoes a change that came after it was asked for', async () => {
  let state, answer
  const rest = (path) => path.endsWith('/all') ? new Promise((r) => { answer = r }) : Promise.resolve({ routines: [row({ enabled: false })] })
  const all = (routines) => ({ routines, failed: [], offset: HOME_ZONE, models: [], own: {} })
  state = p.routinesState(rest, (patch) => { state = { ...state, ...patch } }, () => state)
  state.data = all([row(), row({ id: 'b', profile: 'recall' })])
  const loading = state.load()
  await state.toggle(row(), false)
  answer(all([row()]))
  await loading
  assert.deepEqual(state.data.routines.map((r) => [r.profile, r.enabled]), [['faro', false], ['recall', true]])
})

test('the X takes a failure away at once and tells the hub', async () => {
  let state
  const asked = []
  const bad = row({ problem: { at: '2026-12-25T06:00:00+02:00', text: 'The usage limit was reached.', missed: false } })
  const rest = (path, body) => { asked.push([path, body]); return Promise.resolve({ routines: [row()] }) }
  state = p.routinesState(rest, (patch) => { state = { ...state, ...patch } }, () => state)
  state.data = { routines: [bad], failed: [], offset: HOME_ZONE, models: [], own: {} }
  assert.equal(p.failedCount(state.data), 1)
  const going = state.dismiss(bad)
  assert.equal(p.failedCount(state.data), 0)
  await going
  assert.deepEqual(asked, [['/api/routines/dismiss', { profile: 'faro', id: 'a' }]])
})
