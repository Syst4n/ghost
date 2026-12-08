/**
 * What the Canvas tells about a task, instead of the bots' chat lines (Owner, 8 Dec 2026: "it should show actions
 * and doings and results instead of just chats in a messy way, keep it organized and simple, not lists").
 *
 * - Actions: a bot's tool steps counted by kind ("3 searches", "2 pages", "1 file"), each with an icon.
 * - Doing: one short line of what the bot is doing now.
 * - Result: one short line of what came out (the bot's own summary, else the start of its last reply).
 * - Chart: a small graph a bot can attach for the Canvas.
 *
 * A bot can say all of this itself with a ```canvas block in a reply (key: value lines, like the other cards):
 *
 *   ```canvas
 *   doing: Comparing 3 music APIs
 *   result: The 9 USD plan fits best
 *   chart: bar
 *   title: Price per month
 *   labels: Free, Basic, Pro
 *   values: 0, 9, 29
 *   unit: USD
 *   ```
 *
 * The block never shows in the chat (cards.ts takes it out); only the Canvas draws it. Without one, the Canvas
 * still works from the bot's steps and replies. Shared by every app; no React in here. See docs/CANVAS.md.
 */
import type { FlowEvent, FlowNode, FlowTask } from './workflow'
import { isActive } from './workflow'

export type ChartType = 'bar' | 'line' | 'pie' | 'progress'

export interface CanvasChart {
  type: ChartType
  title?: string
  labels: string[]
  values: number[]
  unit?: string
}

export interface CanvasNote {
  doing?: string
  result?: string
  chart?: CanvasChart
}

export type ActionKind = 'search' | 'web' | 'file' | 'code' | 'memory' | 'look' | 'plan' | 'computer' | 'app' | 'other'

export interface ActionCount {
  kind: ActionKind
  count: number
  /** "3 searches", "1 page". */
  label: string
  /** An SF Symbol name; the iPhone draws it, the web preview maps it to its own icon. */
  icon: string
}

export interface NodeStory {
  actions: ActionCount[]
  doing?: string
  result?: string
  chart?: CanvasChart
}

export interface TaskStory {
  /** Who gave the result (the lead when it has one). */
  by?: string
  result?: string
  chart?: CanvasChart
}

const CANVAS_BLOCK = /\n?```canvas[^\n]*\n([\s\S]*?)(?:```|$)/gi

const short = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? flat.slice(0, max - 1).trimEnd() + '…' : flat
}

const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((v) => String(v).trim()) : typeof value === 'string' ? value.split(/\s*[,|;]\s*/).map((v) => v.trim()) : []

function chartOf(f: Record<string, unknown>): CanvasChart | undefined {
  const raw = f.chart && typeof f.chart === 'object' ? (f.chart as Record<string, unknown>) : f
  const kind = String((raw === f ? f.chart : raw.type) ?? '').toLowerCase().trim()
  const type: ChartType | undefined = /^(bar|bars|column|columns)$/.test(kind) ? 'bar' : /^(line|trend)$/.test(kind) ? 'line'
    : /^(pie|donut|doughnut|share)$/.test(kind) ? 'pie' : /^(progress|meter|gauge)$/.test(kind) ? 'progress' : undefined
  if (!type) return undefined
  const values = list(raw.values ?? raw.value ?? raw.data).map((v) => Number(String(v).replace(/[^\d.+-]/g, ''))).filter((v) => Number.isFinite(v))
  if (!values.length) return undefined
  let labels = list(raw.labels ?? raw.label ?? raw.names)
  if (type === 'progress') {
    // "value: 60" is 60 of 100; "values: 3, 5" is 3 of 5.
    const [done, total] = values.length > 1 ? [values[0]!, values[1]!] : [values[0]!, 100]
    return { type, title: raw.title ? String(raw.title) : undefined, labels: labels.slice(0, 1), values: [Math.max(0, done), Math.max(1, total)], unit: raw.unit ? String(raw.unit) : undefined }
  }
  const count = Math.min(values.length, 12)
  labels = Array.from({ length: count }, (_, i) => labels[i] || String(i + 1))
  return { type, title: raw.title ? String(raw.title) : undefined, labels, values: values.slice(0, count).map((v) => (type === 'pie' ? Math.max(0, v) : v)), unit: raw.unit ? String(raw.unit) : undefined }
}

function fieldsOf(inner: string): Record<string, unknown> | undefined {
  const text = inner.trim()
  if (text.startsWith('{')) {
    try { return JSON.parse(text) as Record<string, unknown> } catch { return undefined }
  }
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const m = /^\s*([A-Za-z][\w ]{0,20}?)\s*:\s*(.+?)\s*$/.exec(line)
    if (m) out[m[1]!.toLowerCase().replace(/\s+/g, '')] = m[2]!
  }
  return Object.keys(out).length ? out : undefined
}

/** The last ```canvas block in a reply, if any. */
export function canvasNote(text: string | undefined): CanvasNote | undefined {
  if (!text || !text.includes('```canvas')) return undefined
  let note: CanvasNote | undefined
  for (const m of text.matchAll(CANVAS_BLOCK)) {
    const f = fieldsOf(m[1] ?? '')
    if (!f) continue
    const doing = f.doing ?? f.now ?? f.status ?? f.say
    const result = f.result ?? f.done ?? f.answer ?? f.summary
    note = {
      doing: doing ? short(String(doing), 120) : undefined,
      result: result ? short(String(result), 220) : undefined,
      chart: chartOf(f),
    }
  }
  return note
}

/** A reply without its ```canvas blocks (what the chat and the Canvas's text show). */
export function withoutCanvas(text: string): string {
  if (!text.includes('```canvas')) return text
  return text.replace(CANVAS_BLOCK, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

const KINDS: Record<ActionKind, { icon: string; one: string; many: string }> = {
  search: { icon: 'magnifyingglass', one: 'search', many: 'searches' },
  web: { icon: 'globe', one: 'page', many: 'pages' },
  file: { icon: 'doc', one: 'file', many: 'files' },
  code: { icon: 'chevron.left.forwardslash.chevron.right', one: 'command', many: 'commands' },
  memory: { icon: 'brain', one: 'memory check', many: 'memory checks' },
  look: { icon: 'eye', one: 'look', many: 'looks' },
  plan: { icon: 'checklist', one: 'plan', many: 'plans' },
  computer: { icon: 'desktopcomputer', one: 'PC step', many: 'PC steps' },
  app: { icon: 'square.grid.2x2', one: 'app action', many: 'app actions' },
  other: { icon: 'wrench.and.screwdriver', one: 'step', many: 'steps' },
}

/** What kind of action a step was, from its tool name, else from its words ("Searching: …", "Opening x.com"). */
export function actionKind(event: Pick<FlowEvent, 'text'> & { tool?: string }): ActionKind {
  const n = (event.tool ?? '').toLowerCase()
  const t = event.text.toLowerCase()
  if (n) {
    if (/search/.test(n) && !/session_search|memory/.test(n)) return 'search'
    if (/browser|web|fetch|url|crawl|scrape|extract/.test(n)) return 'web'
    if (/computer|mouse|keyboard|screen|desktop/.test(n)) return 'computer'
    if (/memory|recall|remember|session_search|knowledge/.test(n)) return 'memory'
    if (/vision|image|photo|snapshot|screenshot/.test(n)) return 'look'
    if (/todo|plan/.test(n)) return 'plan'
    if (/terminal|shell|exec|command|process|python|code/.test(n)) return 'code'
    if (/read|write|edit|patch|file|glob|grep|list|create/.test(n)) return 'file'
    if (/^mcp|composio|light|hue|spotify|gmail|calendar/.test(n)) return 'app'
    return 'other'
  }
  if (/^search/.test(t)) return 'search'
  if (/^(opening|reading|clicking|typing|scrolling|working in the browser)|page/.test(t)) return /looking/.test(t) ? 'look' : 'web'
  if (/memory|past chats/.test(t)) return 'memory'
  if (/^looking/.test(t)) return 'look'
  if (/command/.test(t)) return 'code'
  if (/files?\b/.test(t)) return 'file'
  if (/^planning/.test(t)) return 'plan'
  if (/computer/.test(t)) return 'computer'
  return 'other'
}

export const actionIcon = (kind: ActionKind) => KINDS[kind].icon

/** A bot's steps counted by kind, most first: "3 searches", "2 pages", "1 file". */
export function actionCounts(events: FlowEvent[]): ActionCount[] {
  const counts = new Map<ActionKind, number>()
  for (const e of events) if (e.kind === 'step') counts.set(actionKind(e), (counts.get(actionKind(e)) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([kind, count]) => ({
    kind, count, icon: KINDS[kind].icon, label: `${count} ${count === 1 ? KINDS[kind].one : KINDS[kind].many}`,
  }))
}

/** The start of a reply, as one plain line: no markdown, no cards, no file paths. */
export function gist(text: string, max = 160): string {
  const plain = withoutCanvas(text)
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(?:[a-z]:[\\/]|~\/|\/(?:Users|home)\/)[^\s"']+/gi, ' ')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return short(plain, max)
}

/** What one bot's part comes down to: its actions, what it is doing, what came out, and its chart. */
export function nodeStory(node: FlowNode): NodeStory {
  let note: CanvasNote = {}
  for (const e of node.events) {
    if (e.kind !== 'reply' && e.kind !== 'note') continue
    const n = canvasNote(e.text)
    if (n) note = { doing: n.doing ?? note.doing, result: n.result ?? note.result, chart: n.chart ?? note.chart }
  }
  const lastReply = [...node.events].reverse().find((e) => e.kind === 'reply' && e.state === 'done' && gist(e.text))
  const active = isActive(node.state)
  return {
    actions: actionCounts(node.events),
    doing: active ? note.doing ?? node.now : undefined,
    result: !active ? note.result ?? (lastReply ? gist(lastReply.text) : undefined) : note.result,
    chart: note.chart,
  }
}

/** What the whole task came to: the lead's result (else the last teammate's), and the newest chart any bot drew. */
export function taskStory(task: FlowTask): TaskStory {
  const lead = task.nodes[0]
  if (!lead) return {}
  const leadStory = nodeStory(lead)
  let chart = leadStory.chart
  let chartAt = -1
  if (!chart) {
    for (const node of task.nodes) {
      const story = nodeStory(node)
      const at = Math.max(0, ...node.events.map((e) => e.ts ?? 0))
      if (story.chart && at >= chartAt) { chart = story.chart; chartAt = at }
    }
  }
  if (leadStory.result) return { by: lead.profile, result: leadStory.result, chart }
  const other = [...task.nodes].reverse().find((n) => !isActive(n.state) && nodeStory(n).result)
  return { by: other?.profile, result: other ? nodeStory(other).result : undefined, chart }
}

/** The one thing to show under a running task: someone waiting on you first, else the newest action. */
export function taskNow(task: FlowTask): { node: FlowNode; text: string; kind: ActionKind | 'needs-you' | 'message'; live: boolean; to?: string } | undefined {
  const asking = task.nodes.find((n) => n.state === 'needs-you')
  if (asking) {
    const ask = [...asking.events].reverse().find((e) => e.kind === 'approval' && e.state === 'running')
    return { node: asking, text: ask ? short(ask.text, 120) : 'Needs your OK', kind: 'needs-you', live: true }
  }
  let best: { node: FlowNode; event: FlowEvent } | undefined
  for (const node of task.nodes) {
    for (const event of node.events) {
      if (event.kind !== 'step' && event.kind !== 'sent' && !(event.kind === 'note' && canvasNote(event.text)?.doing)) continue
      const newer = !best || (event.ts ?? 0) > (best.event.ts ?? 0) || ((event.ts ?? 0) === (best.event.ts ?? 0) && node.state === 'working')
      if (newer) best = { node, event }
    }
  }
  if (!best) return undefined
  const { node, event } = best
  const live = event.state === 'running' || node.state === 'working'
  const doing = nodeStory(node).doing
  if (event.kind === 'sent') return { node, text: short(event.text, 120), kind: 'message', live, to: event.bot }
  return { node, text: short(live && doing ? doing : event.text, 120), kind: event.kind === 'step' ? actionKind(event) : 'other', live }
}
