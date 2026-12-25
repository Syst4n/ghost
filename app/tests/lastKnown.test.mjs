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

const k = await import('../src/lib/lastKnown.ts')
const p = await import('../src/lib/routinesPage.ts')
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
const row = (x = {}) => ({ id: 'a', profile: 'default', name: 'Briefing', schedule: '0 6 * * *', when: '0 6 * * *', enabled: true, offset: 120, prompt: 'x', ...x })
const all = (routines, x = {}) => ({ routines, failed: [], offset: 120, models: [], own: {}, ...x })

test('a failed read is tried again by itself, later each time, until one works', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reads = 0
  const load = k.steadyLoad(async () => { reads++; if (reads < 4) throw new Error('timeout'); return true })
  await load()
  for (const [wait, want] of [[999, 1], [1, 2], [1999, 2], [1, 3], [4000, 4], [60_000, 4]]) {
    t.mock.timers.tick(wait)
    await settle()
    assert.equal(reads, want, `after ${wait}`)
  }
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(k.retryDelay), [1000, 2000, 4000, 8000, 15_000, 15_000])
})

test('no retry without a computer to ask', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reads = 0
  await k.steadyLoad(async () => { reads++; return false }, () => false)()
  t.mock.timers.tick(60_000)
  await settle()
  assert.equal(reads, 1)
})

test('one read at a time, and a call during one still sees what came after', async () => {
  const answers = []
  const load = k.steadyLoad(() => new Promise((done) => answers.push(done)))
  const first = load()
  const later = [load(), load(), load()]
  await settle()
  assert.equal(answers.length, 1)
  answers[0](true)
  await first
  await settle()
  assert.equal(answers.length, 2, 'the three calls share one more read')
  answers[1](true)
  await Promise.all(later)
  assert.equal(answers.length, 2)
})

test('a read that never answers is given up, and its late answer is old', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const seen = []
  const load = k.steadyLoad((isCurrent) => { seen.push(isCurrent); return seen.length === 1 ? new Promise(() => {}) : Promise.resolve(true) })
  const first = load()
  t.mock.timers.tick(k.STUCK_MS)
  await first
  t.mock.timers.tick(1000)
  await settle()
  assert.deepEqual(seen.map((f) => f()), [false, true])
})

test('the saved bots come back, and a damaged or empty copy does not', () => {
  const roster = { bots: [{ profile: 'default', name: 'Cucuy' }], sections: ['Home'], userName: 'K' }
  assert.deepEqual(k.unpackRoster(k.packRoster(roster)), roster)
  for (const bad of [null, '', '{', '[]', '3', '{"bots":[]}', '{"bots":[{}]}']) assert.equal(k.unpackRoster(bad), null, String(bad))
})

test('the saved routines come back only for the same computer, and never as running', () => {
  const text = k.packRoutines(all([row({ running: true })]), 'http://a')
  assert.deepEqual(k.unpackRoutines(text, 'http://a'), all([row()]))
  assert.equal(k.unpackRoutines(text, 'http://b'), null)
  for (const bad of [null, '{', '{"hub":"http://a"}', '{"hub":"http://a","data":{}}']) assert.equal(k.unpackRoutines(bad, 'http://a'), null, String(bad))
})

test('a slow computer leaves the last routines on screen; an unreadable bot keeps its own', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let answer = () => Promise.reject(new Error('Hermes: timeout'))
  let state = p.routinesState(() => answer(), (patch) => { state = { ...state, ...patch } }, () => state)
  await state.load()
  assert.deepEqual([state.data, state.late, state.error], [null, true, ''], 'nothing known yet: still trying, not empty')
  answer = () => Promise.resolve(all([row(), row({ id: 'b', profile: 'recall' })]))
  t.mock.timers.tick(1000)
  await settle()
  assert.deepEqual([state.data.routines.length, state.late], [2, false], 'came by itself')
  answer = () => Promise.reject(new Error('timeout'))
  await state.load()
  assert.deepEqual([state.data.routines.length, state.late], [2, true])
  answer = () => Promise.resolve(all([row()], { failed: ['recall'] }))
  await state.load()
  assert.deepEqual(state.data.routines.map((r) => r.profile), ['default', 'recall'])
  answer = () => Promise.resolve(all([row()]))
  await state.load()
  assert.deepEqual(state.data.routines.map((r) => r.profile), ['default'], 'a deleted one still goes')
})

test('a slow answer is used when it comes before the next one does, not after', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const reads = []
  const load = k.steadyLoad((isCurrent) => new Promise((done) => reads.push({ isCurrent, done })))
  const first = load()
  t.mock.timers.tick(k.STUCK_MS)
  await first
  t.mock.timers.tick(1000)
  await settle()
  assert.equal(reads.length, 2, 'asked again')
  assert.equal(reads[0].isCurrent(), true, 'the slow one may still answer')
  reads[1].done(true)
  await settle()
  assert.equal(reads[0].isCurrent(), false, 'its answer is older now')
})

test('a hub on this computer gets time to answer, another one is given up sooner', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/lib/hub.ts', import.meta.url), 'utf8')
  const wait = new Function(`return ${/openingWait = (.*)/.exec(src)[1].replace('origin: string', 'origin')}`)()
  for (const own of ['http://127.0.0.1:7430', 'http://localhost:7430', 'http://[::1]:7430']) assert.equal(wait(own), 45_000, own)
  for (const other of ['http://192.168.1.5:7430', 'https://127.0.0.1.example.com', 'https://pc.example']) assert.equal(wait(other), 9_000, other)
})
