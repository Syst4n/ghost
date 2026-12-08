/**
 * Where everything sits on the PC/Mac/web Canvas (Owner, 8 Dec 2026: the Canvas should fit a PC screen, with the
 * bots and their results aligned together, showing actions, doings and results). Pure numbers, no React. The
 * iPhone keeps its own portrait layout (canvasLayout.ts); this one uses the width a PC has.
 *
 * - Nothing running: every bot floats as a bubble (canvasLayout's scatter, so a bot keeps its spot).
 * - A task running: bots with no part in it shrink into a small row at the top (the dock). Each running task
 *   is a block across the page: its name, how far along it is, then its flow from left to right. The lead sits
 *   in the first column, the teammates it messaged in the next one, their teammates in the one after. Every bot
 *   has its card right beside it (what it is doing or what came out, and its actions), so a bot and its result
 *   read as one row. Lines with rounded corners run from the card of the bot that asked to the teammate.
 *   A teammate's row lines up with the bot that asked it (the first teammate on the same row, the next ones
 *   below), so the lines are short and never cross.
 * - Too narrow for side-by-side columns (a phone-width window): the same flow as an indented list, one bot per
 *   row, each teammate under the bot that asked it.
 * - The block can keep room on its right for a side card (a chart, someone waiting for your OK); on a narrow
 *   block that card goes under the flow.
 * - A bot in two running tasks has its own bubble in the first task's flow and a copy in the second's
 *   (home: false), as on the iPhone. Bubbles keep their key, so the app can glide a bot from its floating spot
 *   to the dock or into a flow.
 */
import type { FlowTask } from './workflow'
import { isActive } from './workflow'
import { DOCK_SIZE, WIRE_RADIUS, pathLength, roundedPath, scatter, type Placed, type Wire } from './canvasLayout'

export const PAD = 24
/** A bot in a task's flow. */
export const FACE = 52
/** Between a bot and its card. */
export const CARD_GAP = 12
/** Room between two columns for the lines. */
export const COL_GAP = 56
export const CARD_MIN = 210
export const CARD_MAX = 340
/** A task's name and progress bar over its flow. */
export const HEAD_H = 58
const DOCK_STEP = 26
const ROW_GAP = 16
const BLOCK_GAP = 40
const SIDE_GAP = 28
/** How far a teammate is indented under the bot that asked it in the narrow list. */
const INDENT = 30
const FLOAT_LABEL = 22

export interface FlowCard {
  /** Same key as the bot's bubble in `nodes`. */
  key: string
  task: string
  /** The FlowNode's key in the task. */
  node: string
  profile: string
  x: number
  y: number
  w: number
  h: number
}

export interface FlowGraph {
  nodes: Placed[]
  cards: FlowCard[]
  wires: Wire[]
  width: number
  height: number
  /** Side by side columns, or the narrow indented list. */
  mode: 'columns' | 'list'
}

export interface DeskBlock {
  task: string
  x: number
  y: number
  width: number
  height: number
  /** The flow under the head. */
  graph: { x: number; y: number; width: number; height: number }
  /** The side card's spot (right of the flow, or under it). */
  side?: { x: number; y: number; width: number; below: boolean }
}

export interface DeskLayout {
  nodes: Placed[]
  cards: FlowCard[]
  wires: Wire[]
  blocks: DeskBlock[]
  dock?: { x: number; y: number; width: number; height: number }
  height: number
}

export interface FlowOptions {
  /** A card's height (the app knows how many lines it shows). */
  rowH: number
  /** Keys of bots that already have their own bubble (a bot in two tasks gets a copy in the second). */
  homes?: Set<string>
}

/** One task's flow, from (x0, y0), at most `width` wide. */
export function layoutFlow(task: FlowTask, x0: number, y0: number, width: number, opts: FlowOptions): FlowGraph {
  const { rowH } = opts
  const homes = opts.homes ?? new Set<string>()
  const known = new Set(task.nodes.map((n) => n.key))
  const kids = new Map<string, FlowTask['nodes']>()
  const roots: FlowTask['nodes'] = []
  for (const node of task.nodes) {
    if (node.parent && known.has(node.parent)) (kids.get(node.parent) ?? kids.set(node.parent, []).get(node.parent)!).push(node)
    else roots.push(node)
  }
  // Each bot's column: one deeper than the bot that asked it (from the tree itself, so a gap in depth can't
  // leave an empty column).
  const col = new Map<string, number>()
  const walk = (node: FlowTask['nodes'][number], c: number) => {
    col.set(node.key, c)
    for (const k of kids.get(node.key) ?? []) walk(k, c + 1)
  }
  roots.forEach((r) => walk(r, 0))
  const cols = Math.max(1, ...[...col.values()].map((c) => c + 1))
  const cardW = (width - cols * (FACE + CARD_GAP) - (cols - 1) * COL_GAP) / cols
  const mode: FlowGraph['mode'] = cardW >= CARD_MIN ? 'columns' : 'list'

  const row = new Map<string, number>()
  let rows = 0
  if (mode === 'columns') {
    // A bot sits on the row of its first teammate; each teammate without teammates of its own takes a new row.
    const place = (node: FlowTask['nodes'][number]): number => {
      const children = kids.get(node.key) ?? []
      if (!children.length) {
        row.set(node.key, rows)
        return rows++
      }
      const first = place(children[0]!)
      children.slice(1).forEach(place)
      row.set(node.key, first)
      return first
    }
    roots.forEach(place)
  } else {
    // One bot per row, in tree order (each teammate right under the bot that asked it).
    const place = (node: FlowTask['nodes'][number]) => {
      row.set(node.key, rows++)
      for (const k of kids.get(node.key) ?? []) place(k)
    }
    roots.forEach(place)
  }

  const w = mode === 'columns' ? Math.min(CARD_MAX, cardW) : 0
  const pitch = FACE + CARD_GAP + w + COL_GAP
  const graphW = mode === 'columns' ? cols * (FACE + CARD_GAP + w) + (cols - 1) * COL_GAP : width
  const nodes: Placed[] = []
  const cards: FlowCard[] = []
  const at = new Map<string, { face: Placed; card: FlowCard }>()
  for (const node of task.nodes) {
    const r = row.get(node.key) ?? 0
    const c = col.get(node.key) ?? 0
    const y = y0 + r * (rowH + ROW_GAP)
    const indent = mode === 'list' ? Math.min(c, 4) * INDENT : 0
    const fx = mode === 'columns' ? x0 + c * pitch : x0 + indent
    const home = !homes.has(node.profile)
    if (home) homes.add(node.profile)
    const key = home ? node.profile : `${task.id}|${node.key}`
    const face: Placed = { key, profile: node.profile, task: task.id, x: fx, y: y + 6, size: FACE, mode: 'tree', home }
    const card: FlowCard = { key, task: task.id, node: node.key, profile: node.profile, x: fx + FACE + CARD_GAP, y, w: mode === 'columns' ? w : width - indent - FACE - CARD_GAP, h: rowH }
    nodes.push(face)
    cards.push(card)
    at.set(node.key, { face, card })
  }

  const wires: Wire[] = []
  for (const link of task.links) {
    const a = at.get(link.from)
    const b = at.get(link.to)
    if (!a || !b) continue
    const ey = b.face.y + FACE / 2
    let points: [number, number][]
    if (mode === 'columns') {
      // From the right edge of the asking bot's card to the left of the teammate's face.
      const sx = a.card.x + a.card.w
      const sy = a.face.y + FACE / 2
      const ex = b.face.x - 3
      const bus = sx + Math.min(COL_GAP / 2, (ex - sx) / 2)
      points = Math.abs(sy - ey) < 1 ? [[sx, sy], [ex, ey]] : [[sx, sy], [bus, sy], [bus, ey], [ex, ey]]
    } else {
      // Down from under the asking bot's face, then right into the teammate's face.
      const sx = a.face.x + FACE / 2
      const sy = a.face.y + FACE + 3
      const ex = b.face.x - 3
      points = Math.abs(sx - ex) < 1 ? [[sx, sy], [ex, b.face.y - 3]] : [[sx, sy], [sx, ey], [ex, ey]]
    }
    wires.push({ key: `${task.id}|${link.to}`, task: task.id, color: task.color, points, d: roundedPath(points, WIRE_RADIUS),
      length: pathLength(points, WIRE_RADIUS), state: link.state, flow: link.flow })
  }
  return { nodes, cards, wires, width: graphW, height: Math.max(rowH, rows * (rowH + ROW_GAP) - ROW_GAP), mode }
}

export interface DeskInput {
  width: number
  /** The visible area's height; the floating bots fill it when nothing runs. */
  height: number
  /** The bots shown when idle, in order (hidden bots left out). */
  bots: string[]
  tasks: FlowTask[]
  /** A card's height in the flow. */
  rowH: number
  /** The side card a task shows (its width and height), if any. */
  side?: (task: FlowTask) => { width: number; height: number } | undefined
}

/** The whole Canvas page: floating bots, or the dock and one block per running task. */
export function layoutDesk(input: DeskInput): DeskLayout {
  const { width, height, bots, rowH } = input
  const running = input.tasks.filter((t) => isActive(t.state)).sort((a, b) => a.startedAt - b.startedAt)
  if (!running.length) {
    const nodes = scatter(bots, width, height, true)
    const bottom = nodes.reduce((m, n) => Math.max(m, n.y + n.size + FLOAT_LABEL + 30), 0)
    return { nodes, cards: [], wires: [], blocks: [], height: Math.max(height, bottom) }
  }
  const nodes: Placed[] = []
  const cards: FlowCard[] = []
  const wires: Wire[] = []
  const blocks: DeskBlock[] = []
  const homes = new Set<string>()
  const busy = new Set(running.flatMap((t) => t.nodes.map((n) => n.profile)))
  const idle = bots.filter((p) => !busy.has(p))

  let y = 12
  let dock: DeskLayout['dock']
  if (idle.length) {
    const perRow = Math.max(1, Math.floor((Math.min(width - PAD * 2, 640) - DOCK_SIZE) / DOCK_STEP) + 1)
    idle.forEach((profile, i) => {
      nodes.push({ key: profile, profile, x: PAD + (i % perRow) * DOCK_STEP, y: y + Math.floor(i / perRow) * (DOCK_SIZE + 6), size: DOCK_SIZE, mode: 'dock', home: true })
    })
    const dockRows = Math.ceil(idle.length / perRow)
    dock = { x: PAD, y, width: Math.min(idle.length, perRow) * DOCK_STEP + (DOCK_SIZE - DOCK_STEP), height: dockRows * (DOCK_SIZE + 6) - 6 }
    y += dock.height + 24
  }

  const inner = width - PAD * 2
  for (const task of running) {
    const side = input.side?.(task)
    // The side card goes right of the flow when the flow still gets two full columns and keeps its
    // columns beside it; else under it.
    const modeAt = (w: number) => layoutFlow(task, 0, 0, w, { rowH, homes: new Set(homes) }).mode
    let right = !!side && inner - side.width - SIDE_GAP >= 2 * (FACE + CARD_GAP + CARD_MIN) + COL_GAP
    if (right && modeAt(inner - side!.width - SIDE_GAP) === 'list' && modeAt(inner) === 'columns') right = false
    const room = right ? inner - side!.width - SIDE_GAP : inner
    const top = y + HEAD_H
    const graph = layoutFlow(task, 0, 0, room, { rowH, homes })
    // Centre a narrow flow when nothing sits beside it.
    const gx = PAD + (right || graph.mode === 'list' ? 0 : Math.max(0, (room - graph.width) / 2))
    for (const n of graph.nodes) nodes.push({ ...n, x: n.x + gx, y: n.y + top })
    for (const c of graph.cards) cards.push({ ...c, x: c.x + gx, y: c.y + top })
    for (const w of graph.wires) {
      const points = w.points.map(([px, py]) => [px + gx, py + top] as [number, number])
      wires.push({ ...w, points, d: roundedPath(points, WIRE_RADIUS) })
    }
    let height = HEAD_H + graph.height
    let sideSpot: DeskBlock['side']
    if (side && right) {
      sideSpot = { x: PAD + inner - side.width, y: top, width: side.width, below: false }
      height = Math.max(height, HEAD_H + side.height)
    } else if (side) {
      sideSpot = { x: PAD, y: top + graph.height + 20, width: Math.min(inner, Math.max(side.width, 420)), below: true }
      height += 20 + side.height
    }
    blocks.push({ task: task.id, x: PAD, y, width: inner, height, graph: { x: gx, y: top, width: graph.width, height: graph.height }, side: sideSpot })
    y += height + BLOCK_GAP
  }
  return { nodes, cards, wires, blocks, dock, height: y - BLOCK_GAP + 24 }
}
