/**
 * Where everything sits on the workflow canvas, from iPhone portrait to desktop landscape.
 * Pure numbers, no React, shared by every app.
 *
 * - No task running: every bot floats as a bubble (seeded spots, so each bot keeps its place between visits).
 * - A task running: bots with no part shrink and stack together top-left (the dock). The bots in a task are big
 *   and form its tree: the lead on top, the teammates it messaged below it, their teammates below them, joined
 *   by solid wires with rounded corners in the task's colour. Under each tree sits one card: what is happening now,
 *   or the result (the app says how tall it is).
 * - A bot in two running tasks lives in the first one's tree; the second tree shows a copy (home: false).
 * - Any number of bots fits: rows wrap, the dock grows a row, and the content just gets taller (it scrolls).
 */
import type { FlowLink, FlowTask } from './workflow'
import { isActive } from './workflow'

export type NodeMode = 'float' | 'dock' | 'tree'

export interface Placed {
  key: string
  profile: string
  task?: string
  x: number
  y: number
  size: number
  mode: NodeMode
  /** The bot's own bubble (one per bot). A copy in a second task's tree has home false. */
  home: boolean
  /** Room for the name and the "now" line under a tree node. */
  labelW?: number
  /** Floating bubbles: a slow loop, different for each bot. */
  drift?: { ms: number; dx: number; dy: number; phase: number }
}

export interface Wire {
  key: string
  task: string
  color: string
  /** From the asking bot down to the teammate. */
  points: [number, number][]
  /** The same line as an SVG path with rounded corners, and its length (for the pulse that runs along it). */
  d: string
  length: number
  state: FlowLink['state']
  flow?: FlowLink['flow']
}

export interface Block {
  task: string
  x: number
  y: number
  width: number
  height: number
  /** Where the card under the tree starts, and its height. */
  feedY: number
  feedH: number
}

export interface CanvasLayout {
  nodes: Placed[]
  wires: Wire[]
  blocks: Block[]
  dock?: { x: number; y: number; width: number; height: number }
  height: number
}

export interface CanvasInput {
  width: number
  /** The visible area; the float field fills it, and the content may grow past it (it scrolls). */
  height: number
  /** The bots shown when idle, in order (hidden bots left out; a hidden bot in a task still shows in its tree). */
  bots: string[]
  tasks: FlowTask[]
  landscape?: boolean
  /** Height of the card under each tree (the app knows what it will show). Default 0. */
  footer?: (task: FlowTask) => number
}

export const PAD = 16
export const DOCK_SIZE = 32
const DOCK_STEP = 24
export const HEAD_H = 40
export const LABEL_H = 46
/** How round the wires' corners are. */
export const WIRE_RADIUS = 16
const WIRE_GAP = 34
const BLOCK_GAP = 30
const FLOAT_LABEL = 22

/** A small seeded random generator, so a bot's bubble lands in the same spot every time. */
export function seeded(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    h ^= h >>> 16
    return (h >>> 0) / 4294967296
  }
}

/**
 * Scatter the bubbles over the whole area: one loose grid cell per bot, the cells shuffled and each bubble
 * placed somewhere inside its cell, so they look random but never pile up or leave half the screen empty.
 * Past about 15 bots the cells stop shrinking and the field gets taller instead.
 */
export function scatter(bots: string[], w: number, h: number, landscape = false): Placed[] {
  if (!bots.length) return []
  const n = bots.length
  const portraitCols = n <= 2 ? n : n <= 6 ? 2 : n <= 15 ? 3 : Math.max(3, Math.floor(w / 110))
  // Wide screens: as many columns as fit, then evened out so the last row isn't left nearly empty.
  const wide = Math.min(n, Math.max(portraitCols, Math.floor(w / 190)))
  const cols = landscape ? Math.ceil(n / Math.ceil(n / wide)) : portraitCols
  const rows = Math.ceil(n / cols)
  const cw = w / cols
  const ch = Math.max(h / rows, 128)
  const big = Math.max(44, Math.min(cw - 34, ch - FLOAT_LABEL - 30, 104))
  const order = seeded(bots.join('|'))
  const cells = Array.from({ length: cols * rows }, (_, i) => i).sort(() => order() - 0.5)
  return bots.map((profile, i) => {
    const rnd = seeded(profile)
    const size = Math.round(big * (0.78 + rnd() * 0.22))
    const cell = cells[i]!
    const cx = (cell % cols) * cw
    const cy = Math.floor(cell / cols) * ch
    const x = Math.min(w - size - 12, cx + 6 + rnd() * Math.max(0, cw - size - 36) + 12)
    const y = cy + 6 + rnd() * Math.max(0, ch - size - FLOAT_LABEL - 24)
    return { key: profile, profile, x, y, size, mode: 'float', home: true,
      drift: { ms: 9000 + rnd() * 7000, dx: 6 + rnd() * 10, dy: 8 + rnd() * 12, phase: rnd() * Math.PI * 2 } }
  })
}

const childSize = (count: number) => (count <= 1 ? 64 : count === 2 ? 62 : count === 3 ? 58 : 52)

/** One task's tree inside a column, from (x0, y0). */
function tree(task: FlowTask, x0: number, y0: number, width: number, homes: Set<string>, footer: number, lead: number) {
  const nodes: Placed[] = []
  const at = new Map<string, Placed>()
  const levels: FlowTask['nodes'][] = []
  for (const node of task.nodes) (levels[node.depth] ??= []).push(node)
  let y = y0 + HEAD_H
  for (const [depth, level] of levels.entries()) {
    if (!level?.length) continue
    const size = depth === 0 ? lead : childSize(level.length)
    const perRow = Math.max(1, Math.floor(width / (size + 40)))
    for (let start = 0; start < level.length; start += perRow) {
      const row = level.slice(start, start + perRow)
      const slot = Math.min(width / row.length, size + 96)
      const left = x0 + (width - slot * row.length) / 2
      row.forEach((node, i) => {
        const cx = left + slot * (i + 0.5)
        const home = !homes.has(node.profile)
        if (home) homes.add(node.profile)
        const placed: Placed = { key: home ? node.profile : `${task.id}|${node.key}`, profile: node.profile, task: task.id,
          x: cx - size / 2, y, size, mode: 'tree', home, labelW: slot - 6 }
        nodes.push(placed)
        at.set(node.key, placed)
      })
      y += size + LABEL_H + (start + perRow < level.length ? 22 : 0)
    }
    y += WIRE_GAP
  }
  const wires: Wire[] = []
  for (const link of task.links) {
    const a = at.get(link.from)
    const b = at.get(link.to)
    if (!a || !b) continue
    // From the asking bot's ring (the line runs behind its name) to the top of the teammate's ring: one unbroken
    // line, so the two read as connected.
    const sx = a.x + a.size / 2
    const sy = a.y + a.size * 1.06
    const ex = b.x + b.size / 2
    const ey = b.y - b.size * 0.06
    const bus = Math.max(sy + LABEL_H + 6, ey - 18)
    const points: [number, number][] = Math.abs(sx - ex) < 1 ? [[sx, sy], [ex, ey]] : [[sx, sy], [sx, bus], [ex, bus], [ex, ey]]
    wires.push({ key: `${task.id}|${link.to}`, task: task.id, color: task.color, points, d: roundedPath(points, WIRE_RADIUS), length: pathLength(points, WIRE_RADIUS), state: link.state, flow: link.flow })
  }
  const feedY = y - WIRE_GAP + 10
  const height = feedY + footer - y0
  return { nodes, wires, block: { task: task.id, x: x0, y: y0, width, height, feedY, feedH: footer } }
}

export function layoutCanvas(input: CanvasInput): CanvasLayout {
  const { width, height, bots, landscape } = input
  const active = input.tasks.filter((t) => isActive(t.state)).sort((a, b) => a.startedAt - b.startedAt)
  if (!active.length) {
    const nodes = scatter(bots, width, height, landscape)
    const bottom = nodes.reduce((m, n) => Math.max(m, n.y + n.size + FLOAT_LABEL + 30), 0)
    return { nodes, wires: [], blocks: [], height: Math.max(height, bottom) }
  }
  const homes = new Set<string>()
  const nodes: Placed[] = []
  const wires: Wire[] = []
  const blocks: Block[] = []
  const inTasks = new Set(active.flatMap((t) => t.nodes.map((n) => n.profile)))
  const idle = bots.filter((p) => !inTasks.has(p))

  // The dock: idle bots, small, stacked together from the top-left corner.
  let y = 8
  let dock: CanvasLayout['dock']
  if (idle.length) {
    const room = (landscape ? Math.min(width * 0.4, 420) : width * 0.62) - DOCK_SIZE
    const perRow = Math.max(1, Math.floor(room / DOCK_STEP) + 1)
    idle.forEach((profile, i) => {
      const row = Math.floor(i / perRow)
      nodes.push({ key: profile, profile, x: PAD + (i % perRow) * DOCK_STEP, y: y + row * (DOCK_SIZE + 6), size: DOCK_SIZE, mode: 'dock', home: true })
    })
    const rows = Math.ceil(idle.length / perRow)
    const w = Math.min(idle.length, perRow) * DOCK_STEP + (DOCK_SIZE - DOCK_STEP)
    dock = { x: PAD, y, width: w, height: rows * (DOCK_SIZE + 6) - 6 }
    y += dock.height + 22
  }

  // The trees: one column on a phone; side by side on a wide screen.
  const usable = width - PAD * 2
  const cols = landscape ? Math.max(1, Math.min(active.length, Math.floor(usable / 360))) : 1
  const colW = usable / cols
  const lead = landscape ? 84 : 76
  for (let start = 0; start < active.length; start += cols) {
    let rowH = 0
    active.slice(start, start + cols).forEach((task, i) => {
      const footer = Math.max(0, input.footer ? input.footer(task) : 0)
      const t = tree(task, PAD + i * colW + (cols > 1 ? 8 : 0), y, colW - (cols > 1 ? 16 : 0), homes, footer, lead)
      nodes.push(...t.nodes)
      wires.push(...t.wires)
      blocks.push(t.block)
      rowH = Math.max(rowH, t.block.height)
    })
    y += rowH + BLOCK_GAP
  }
  return { nodes, wires, blocks, dock, height: y }
}

/** How far each corner can round: the radius, but never more than half of either side it joins. */
function corners(points: [number, number][], r: number): number[] {
  const seg = (i: number) => Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1])
  return points.map((_, i) => (i === 0 || i === points.length - 1 ? 0 : Math.min(r, seg(i) / 2, seg(i + 1) / 2)))
}

/** A line through the points with rounded corners, as an SVG path ("M … L … Q … L …"). */
export function roundedPath(points: [number, number][], r: number): string {
  if (points.length < 2) return ''
  const k = corners(points, r)
  const f = (n: number) => n.toFixed(1)
  let d = `M${f(points[0]![0])} ${f(points[0]![1])}`
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i]!
    const c = k[i]!
    if (!c) { d += ` L${f(x)} ${f(y)}`; continue }
    const [px, py] = points[i - 1]!
    const [nx, ny] = points[i + 1]!
    const inLen = Math.hypot(x - px, y - py) || 1
    const outLen = Math.hypot(nx - x, ny - y) || 1
    d += ` L${f(x - ((x - px) / inLen) * c)} ${f(y - ((y - py) / inLen) * c)}`
    d += ` Q${f(x)} ${f(y)} ${f(x + ((nx - x) / outLen) * c)} ${f(y + ((ny - y) / outLen) * c)}`
  }
  return d
}

/** The length of that rounded line (each rounded corner is close to a quarter circle). */
export function pathLength(points: [number, number][], r: number): number {
  const k = corners(points, r)
  let total = 0
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1])
  for (const c of k) total -= c ? 2 * c - (Math.PI / 2) * c : 0
  return total
}

/** A point part-way (0 to 1) along a wire, for the data dots that travel on it. */
export function along(points: [number, number][], t: number): [number, number] {
  let total = 0
  for (let i = 1; i < points.length; i++) total += Math.abs(points[i]![0] - points[i - 1]![0]) + Math.abs(points[i]![1] - points[i - 1]![1])
  let left = Math.max(0, Math.min(1, t)) * total
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!
    const [bx, by] = points[i]!
    const len = Math.abs(bx - ax) + Math.abs(by - ay)
    if (left <= len || i === points.length - 1) {
      const f = len ? left / len : 0
      return [ax + (bx - ax) * f, ay + (by - ay) * f]
    }
    left -= len
  }
  return points[0] ?? [0, 0]
}
