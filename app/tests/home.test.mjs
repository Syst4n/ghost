import assert from 'node:assert/strict'
import { test } from 'node:test'

const { homeBot, homeGreeting, pickedHomeBot, visitRows } = await import('../src/lib/home.ts')

test('Home talks to the featured bot, else the default profile, else the first visible bot', () => {
  const bots = [{ profile: 'a' }, { profile: 'default' }, { profile: 'b', featured: true, hidden: true }]
  assert.equal(homeBot(bots).profile, 'default')
  assert.equal(homeBot([...bots, { profile: 'c', featured: true }]).profile, 'c')
  assert.equal(homeBot([{ profile: 'x', hidden: true }, { profile: 'y' }]).profile, 'y')
  assert.equal(homeBot([]), undefined)
})

test('the bot picked to open first wins, unless it is hidden or gone', () => {
  const bots = [{ profile: 'default' }, { profile: 'c', featured: true }, { profile: 'lumen', home: true }]
  assert.equal(homeBot(bots).profile, 'lumen')
  assert.equal(pickedHomeBot(bots).profile, 'lumen')
  const hidden = [{ profile: 'default' }, { profile: 'c', featured: true }, { profile: 'lumen', home: true, hidden: true }]
  assert.equal(homeBot(hidden).profile, 'c')
  assert.equal(pickedHomeBot(hidden), undefined)
  assert.equal(pickedHomeBot([{ profile: 'default' }]), undefined)
})

test('the greeting uses the first name and fits the time of day', () => {
  const at = (hour, day = 3) => new Date(2026, 11, 6 + day - 0, hour)
  assert.equal(homeGreeting('Owner S', at(9), 0), 'Good morning, Owner')
  assert.equal(homeGreeting('', at(15), 0), 'Good afternoon')
  assert.equal(homeGreeting('  ', at(20), 0), 'Good evening')
  assert.equal(homeGreeting('', at(9), 0.999).includes('{n}'), false)
  for (let i = 0; i < 50; i++) {
    const night = homeGreeting('Owner', at(2), i / 50)
    assert.ok(night.includes('Owner') && !/morning|afternoon|evening/i.test(night), night)
    const morning = homeGreeting('Owner', at(8), i / 50)
    assert.ok(!/afternoon|evening|late|Still up/i.test(morning), morning)
  }
})

test('the greeting changes from visit to visit', () => {
  const seen = new Set(Array.from({ length: 40 }, (_, i) => homeGreeting('Owner', new Date(2026, 11, 8, 10), i / 40)))
  assert.ok(seen.size >= 5)
})

test('a visit shows only rows from when the app opened, untimed rows go with the row before them', () => {
  const rows = [{ ts: 1 }, {}, { ts: 5 }, {}, { ts: 9 }]
  assert.deepEqual(visitRows(rows, null), rows)
  assert.deepEqual(visitRows(rows, 5), [{ ts: 5 }, {}, { ts: 9 }])
  assert.deepEqual(visitRows(rows, 10), [])
})
