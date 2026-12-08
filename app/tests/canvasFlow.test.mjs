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

const { layoutFlow, layoutDesk } = await import('../src/lib/canvasFlow.ts')

const ROW = 116
const node = (key, profile, parent, depth, state = 'working') => ({ key, profile, parent, depth, state, events: [], steps: 0 })
const link = (from, to, state = 'active') => ({ from, to, state, sent: '' })
// Maestro leads; Riff and Atlas are its teammates; Riff asked Sage.
const project = (id = 't1', state = 'working', startedAt = 1) => ({
  id, title: 'Build a music app', lead: 'maestro', origin: 'you', asked: 'Build a music app', startedAt, updatedAt: startedAt,
  state, steps: 4, color: '#9B6BFF',
  nodes: [
    node('maestro', 'maestro', undefined, 0, 'waiting'),
    node('maestro/riff', 'riff', 'maestro', 1),
    node('maestro/riff/sage', 'sage', 'maestro/riff', 2),
    node('maestro/atlas', 'atlas', 'maestro', 1),
  ],
  links: [link('maestro', 'maestro/riff'), link('maestro/riff', 'maestro/riff/sage'), link('maestro', 'maestro/atlas', 'answered')],
})

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

test('a wide screen lays a project out in columns, one per level of the tree', () => {
  const g = layoutFlow(project(), 0, 0, 1100, { rowH: ROW })
  assert.equal(g.mode, 'columns')
  const card = Object.fromEntries(g.cards.map((c) => [c.profile, c]))
  // Lead, its teammate and that teammate's teammate on one row, left to right.
  assert.equal(card.maestro.y, card.riff.y)
  assert.equal(card.riff.y, card.sage.y)
  assert.ok(card.maestro.x < card.riff.x && card.riff.x < card.sage.x)
  // The second teammate goes on the next row, in the teammates' column.
  assert.equal(card.atlas.x, card.riff.x)
  assert.ok(card.atlas.y > card.riff.y)
  // Every card fits the width, none overlap, all the same width.
  for (const c of g.cards) assert.ok(c.x + c.w <= 1100 + 0.5, `${c.profile} inside the width`)
  for (const a of g.cards) for (const b of g.cards) if (a !== b) assert.ok(!overlaps(a, b), `${a.profile} and ${b.profile} apart`)
  assert.equal(new Set(g.cards.map((c) => Math.round(c.w))).size, 1)
  assert.ok(g.width <= 1100)
})

test('a hand-off on the same row is one straight line; a lower teammate gets an elbow', () => {
  const g = layoutFlow(project(), 0, 0, 1100, { rowH: ROW })
  const wire = Object.fromEntries(g.wires.map((w) => [w.key, w]))
  assert.equal(wire['t1|maestro/riff'].points.length, 2)
  assert.equal(wire['t1|maestro/riff/sage'].points.length, 2)
  const elbow = wire['t1|maestro/atlas'].points
  assert.equal(elbow.length, 4)
  // It leaves from the lead's card and ends at Atlas's face.
  const maestro = g.cards.find((c) => c.profile === 'maestro')
  const atlas = g.nodes.find((n) => n.profile === 'atlas')
  assert.equal(elbow[0][0], maestro.x + maestro.w)
  assert.ok(elbow[3][0] < atlas.x && atlas.x - elbow[3][0] < 6)
  assert.equal(elbow[3][1], atlas.y + atlas.size / 2)
  assert.equal(wire['t1|maestro/atlas'].state, 'answered')
})

test('a narrow screen falls back to an indented list, one bot per row', () => {
  const g = layoutFlow(project(), 0, 0, 600, { rowH: ROW })
  assert.equal(g.mode, 'list')
  const ys = g.cards.map((c) => c.y)
  assert.equal(new Set(ys).size, 4)
  const card = Object.fromEntries(g.cards.map((c) => [c.profile, c]))
  // Tree order: Sage sits right under Riff, deeper in; Atlas after them at Riff's depth.
  assert.ok(card.riff.y < card.sage.y && card.sage.y < card.atlas.y)
  assert.ok(card.sage.x > card.riff.x)
  assert.equal(card.atlas.x, card.riff.x)
  for (const c of g.cards) assert.ok(c.x + c.w <= 600 + 0.5)
})

test('with nothing running every bot floats', () => {
  const bots = ['maestro', 'riff', 'sage', 'atlas', 'echo']
  const d = layoutDesk({ width: 1100, height: 420, bots, tasks: [project('t1', 'done')], rowH: ROW })
  assert.equal(d.blocks.length, 0)
  assert.equal(d.nodes.length, bots.length)
  assert.ok(d.nodes.every((n) => n.mode === 'float' && n.home))
})

test('a running task docks the idle bots and gives each task its own block', () => {
  const bots = ['maestro', 'riff', 'sage', 'atlas', 'echo', 'scout']
  const second = { ...project('t2', 'working', 2), nodes: [node('riff', 'riff', undefined, 0)], links: [] }
  const d = layoutDesk({ width: 1100, height: 420, bots, tasks: [second, project('t1')], rowH: ROW })
  assert.deepEqual(d.blocks.map((b) => b.task), ['t1', 't2'], 'oldest task first')
  assert.ok(d.dock)
  const docked = d.nodes.filter((n) => n.mode === 'dock').map((n) => n.profile).sort()
  assert.deepEqual(docked, ['echo', 'scout'])
  assert.ok(d.blocks[0].y >= d.dock.y + d.dock.height)
  assert.ok(d.blocks[1].y >= d.blocks[0].y + d.blocks[0].height)
  // Riff works in both: its own bubble in the first task, a copy in the second.
  const riffs = d.nodes.filter((n) => n.profile === 'riff')
  assert.equal(riffs.length, 2)
  assert.deepEqual(riffs.map((n) => n.home), [true, false])
  assert.equal(riffs[1].key, 't2|riff')
  assert.equal(new Set(d.nodes.map((n) => n.key)).size, d.nodes.length, 'keys are unique')
})

test('a side card sits right of a flow that keeps its columns, else under it', () => {
  const bots = ['maestro', 'riff', 'sage', 'atlas']
  const side = () => ({ width: 340, height: 90 })
  const wide = layoutDesk({ width: 1600, height: 420, bots, tasks: [project()], rowH: ROW, side })
  assert.equal(wide.blocks[0].side.below, false)
  const g = wide.blocks[0].graph
  assert.ok(g.x + g.width <= wide.blocks[0].side.x, 'the flow stays left of the side card')
  // At 1100 the three columns only fit without the side card, so the card goes under the flow.
  const mid = layoutDesk({ width: 1100, height: 420, bots, tasks: [project()], rowH: ROW, side })
  assert.equal(mid.blocks[0].side.below, true)
  assert.ok(mid.cards.every((c) => c.y + c.h <= mid.blocks[0].side.y))
  assert.equal(layoutFlow(project(), 0, 0, 1100 - 48, { rowH: ROW }).mode, 'columns')
})
