import assert from 'node:assert/strict'
import test from 'node:test'
import { createChase, whereNow } from '../src/lib/chase.ts'

/** Runs it at 60 frames a second while `end` changes; gives every position. */
function run({ ms, end, free = () => true, start = 0 }) {
  let t = 0, y = start, next
  const seen = []
  const chase = createChase({ from: () => y, end: () => end(t), move: (to) => { y = to; seen.push({ t, y }) }, free: () => free(t), now: () => t, frame: (fn) => { next = fn; return 1 }, drop: () => { next = undefined } })
  chase.go()
  for (; t < ms; t += 1000 / 60) { const fn = next; next = undefined; fn?.(); if (!chase.running()) chase.go() }
  return { seen, y }
}

test('a line every 180 ms: the chat never stops and never goes back', () => {
  const { seen } = run({ ms: 5000, end: (t) => 27 * (1 + Math.floor(t / 180)) })
  const later = seen.filter((p) => p.t > 600)
  const steps = later.slice(1).map((p, i) => p.y - later[i].y)
  assert.ok(Math.min(...steps) > 1, `slowest step ${Math.min(...steps)}`)
  assert.ok(Math.max(...steps) < 5, `fastest step ${Math.max(...steps)}`)
  for (const p of later) assert.ok(27 * (1 + Math.floor(p.t / 180)) - p.y < 60, 'at most about two lines behind')
})

test('it comes to rest exactly at the end, without running past it', () => {
  const { seen, y } = run({ ms: 2000, end: () => 140 })
  assert.equal(y, 140)
  assert.ok(seen.every((p) => p.y <= 140.001))
})

test('a finger on the list stops it at once', () => {
  const { seen } = run({ ms: 1000, end: () => 500, free: (t) => t < 100 })
  assert.ok(seen.at(-1).t < 100)
})

test('moved by something else: it goes on from there, and a late position is not taken for that', () => {
  assert.equal(whereNow(100, 96, 122), 122)
  assert.equal(whereNow(100, 96, 96), 100)
  assert.equal(whereNow(100, 96, 100.3), 100)
})
