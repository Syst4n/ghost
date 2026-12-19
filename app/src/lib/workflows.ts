/**
 * Workflows (9 Dec 2026, KHA-66, Owner: "the workflow panel like OpenBot, with all of its features"). A workflow is a
 * board of steps joined by arrows: a trigger starts it, each step passes its answer to the next, a condition picks a
 * branch, an approval waits for Owner. The hub runs them (hub/groove_hub/workflow_engine.py); this file is the shape,
 * the step catalog, the templates and the board's geometry. No React in here.
 */

export type NodeKind = 'trigger' | 'prompt' | 'asset' | 'image' | 'video' | 'agent' | 'llm' | 'condition' | 'review' | 'wait'
  | 'approval' | 'output' | 'note'
export type Branch = 'yes' | 'no'

/** `locked`: the step can't be moved or deleted until it's unlocked (right-click > Unlock, or Shift+Cmd+L). */
export interface WfNode { id: string; kind: NodeKind; x: number; y: number; fields: Record<string, string>; locked?: boolean }
export interface WfEdge { id: string; from: string; to: string; branch?: Branch }
/** `lead` is the bot responsible for the workflow, who reports its result; '' = whoever starts it (the bot that ran it,
 *  else the person's Opens-first bot). */
export interface Workflow { id: string; name: string; active: boolean; nodes: WfNode[]; edges: WfEdge[]; updated?: number; lead?: string }

export type AttachType = 'image' | 'video' | 'audio' | 'file' | 'folder' | 'link'
export interface Attachment { ref: string; name: string; type: AttachType; missing?: boolean }

export type StepState = 'running' | 'waiting' | 'done' | 'failed' | 'declined' | 'skipped' | 'interrupted'
export interface RunStep {
  state: StepState; output?: string; error?: string; branch?: Branch; reason?: string; question?: string; file?: string
  started?: number; finished?: number; files?: Attachment[]; bot?: string
  /** The prompt a writer bot wrote for an image, video or llm step. */
  prompt?: string
  /** Review steps: which try this is (1 = first look); the reviewed step's own count of runs. */
  attempt?: number
  /** Wait steps: when the wait ends (seconds since 1970). */
  until?: number
}
export interface WfRun {
  /** 'interrupted': the hub restarted while it ran; POST /api/workflows/resume {run} carries it on. */
  id: string; workflow: string; name: string; reason: string; state: 'running' | 'done' | 'failed' | 'declined' | 'stopped' | 'interrupted'
  started: number; finished?: number; steps: Record<string, RunStep>; lead?: string; only?: string
  /** Who started it: 'you', 'schedule', or a bot's profile. */
  by?: string
}

/** Steps whose arrows carry a yes or a no. */
export const BRANCHING: readonly NodeKind[] = ['condition', 'review']
export const branches = (kind: NodeKind) => BRANCHING.includes(kind)

export type Group = 'Inputs' | 'Steps' | 'Flow' | 'Board'
export interface KindInfo { kind: NodeKind; label: string; group: Group; hint: string; fields: Record<string, string>; ins: boolean; outs: boolean }

/** Every step type, in the order the Add menu lists them. */
export const KINDS: readonly KindInfo[] = [
  { kind: 'trigger', label: 'Trigger', group: 'Inputs', hint: 'Starts the workflow, by hand or on a schedule',
    fields: { trigger: 'manual', every: 'day', time: '08:00', day: 'mon' }, ins: false, outs: true },
  { kind: 'prompt', label: 'Prompt', group: 'Inputs', hint: 'Fixed text passed to the next step', fields: { text: '' }, ins: true, outs: true },
  { kind: 'asset', label: 'Attachments', group: 'Inputs', hint: 'Pictures, videos, files, folders or links for the next step',
    fields: { items: '', note: '' }, ins: true, outs: true },
  { kind: 'image', label: 'Image', group: 'Steps', hint: 'A picture from an image model; pictures before it are its start',
    fields: { provider: '', model: '', prompt: '', aspect: '1:1', writer: '' }, ins: true, outs: true },
  { kind: 'video', label: 'Video', group: 'Steps', hint: 'A short clip from a video model; a picture before it is the first frame',
    fields: { provider: '', model: '', prompt: '', aspect: '16:9', duration: '5', writer: '' }, ins: true, outs: true },
  { kind: 'agent', label: 'Agent', group: 'Steps', hint: 'One of your bots does a task with its tools',
    fields: { bot: '', task: '{{input}}', provider: '', model: '' }, ins: true, outs: true },
  { kind: 'llm', label: 'LLM', group: 'Steps', hint: 'One model answer, no tools', fields: { prompt: 'Summarize this in 5 lines.', writer: '', provider: '', model: '' }, ins: true, outs: true },
  { kind: 'review', label: 'Review', group: 'Steps', hint: 'A bot checks the work; if it isn\'t right, the step before tries again',
    fields: { bot: '', criteria: '', retries: '1', provider: '', model: '' }, ins: true, outs: true },
  { kind: 'condition', label: 'Condition', group: 'Flow', hint: 'A yes or no question picks the next step',
    fields: { rule: '' }, ins: true, outs: true },
  { kind: 'wait', label: 'Wait', group: 'Flow', hint: 'Pauses for some minutes, then goes on', fields: { minutes: '10' }, ins: true, outs: true },
  { kind: 'approval', label: 'Approval', group: 'Flow', hint: 'Waits for your OK, or a bot\'s, before going on', fields: { question: 'Go ahead?', by: '' }, ins: true, outs: true },
  { kind: 'output', label: 'Output', group: 'Flow', hint: 'Sends you a notification or saves a file',
    fields: { target: 'notify' }, ins: true, outs: false },
  { kind: 'note', label: 'Note', group: 'Board', hint: 'A sticky note on the board; never runs', fields: { text: '' }, ins: false, outs: false },
]

export const kindInfo = (kind: NodeKind): KindInfo => KINDS.find((k) => k.kind === kind) ?? KINDS[0]

export const NODE_W = 260
export const NODE_H = 150
const GAP_X = 90
const GAP_Y = 50

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

export function newNode(kind: NodeKind, x: number, y: number): WfNode {
  return { id: uid(), kind, x: Math.round(x), y: Math.round(y), fields: { ...kindInfo(kind).fields } }
}

/** Searches the Add menu: label, group and hint, case ignored. */
export function findKinds(query: string): KindInfo[] {
  const q = query.trim().toLowerCase()
  return q ? KINDS.filter((k) => `${k.label} ${k.group} ${k.hint}`.toLowerCase().includes(q)) : [...KINDS]
}

/** Whether an arrow from `from` to `to` may be drawn. A condition's or review's two branches each get their own arrow. */
export function canConnect(wf: Workflow, from: string, to: string, branch?: Branch): boolean {
  if (from === to) return false
  const a = wf.nodes.find((n) => n.id === from)
  const b = wf.nodes.find((n) => n.id === to)
  if (!a || !b || !kindInfo(a.kind).outs || !kindInfo(b.kind).ins) return false
  if (branches(a.kind) !== Boolean(branch)) return false
  return !wf.edges.some((e) => e.from === from && e.to === to && e.branch === branch)
}

export function connect(wf: Workflow, from: string, to: string, branch?: Branch): Workflow {
  if (!canConnect(wf, from, to, branch)) return wf
  return { ...wf, edges: [...wf.edges, { id: uid(), from, to, ...(branch ? { branch } : {}) }] }
}

/** Deletes steps and their arrows. Locked steps stay. */
export function removeNodes(wf: Workflow, wanted: ReadonlySet<string>): Workflow {
  const ids = new Set([...wanted].filter((id) => !wf.nodes.find((n) => n.id === id)?.locked))
  return { ...wf, nodes: wf.nodes.filter((n) => !ids.has(n.id)), edges: wf.edges.filter((e) => !ids.has(e.from) && !ids.has(e.to)) }
}

export function setField(wf: Workflow, id: string, key: string, value: string): Workflow {
  return { ...wf, nodes: wf.nodes.map((n) => (n.id === id ? { ...n, fields: { ...n.fields, [key]: value } } : n)) }
}

export function moveNode(wf: Workflow, id: string, x: number, y: number): Workflow {
  return { ...wf, nodes: wf.nodes.map((n) => (n.id === id && !n.locked ? { ...n, x: Math.round(x), y: Math.round(y) } : n)) }
}

/** What Copy keeps: the steps and the arrows between them (arrows to steps left behind are dropped). */
export interface Clip { nodes: WfNode[]; edges: WfEdge[] }

export function copyNodes(wf: Workflow, ids: ReadonlySet<string>): Clip {
  return { nodes: wf.nodes.filter((n) => ids.has(n.id)), edges: wf.edges.filter((e) => ids.has(e.from) && ids.has(e.to)) }
}

/** Adds a copy of `clip` moved by (dx, dy), with new ids, unlocked. Returns the workflow and the new steps' ids. */
export function pasteNodes(wf: Workflow, clip: Clip, dx = 40, dy = 40): { workflow: Workflow; ids: string[] } {
  const ids = new Map(clip.nodes.map((n) => [n.id, uid()]))
  const nodes = clip.nodes.map((n) => ({ id: ids.get(n.id)!, kind: n.kind, x: Math.round(n.x + dx), y: Math.round(n.y + dy), fields: { ...n.fields } }))
  const edges = clip.edges.map((e) => ({ ...e, id: uid(), from: ids.get(e.from)!, to: ids.get(e.to)! }))
  return { workflow: { ...wf, nodes: [...wf.nodes, ...nodes], edges: [...wf.edges, ...edges] }, ids: nodes.map((n) => n.id) }
}

export const duplicateNodes = (wf: Workflow, ids: ReadonlySet<string>) => pasteNodes(wf, copyNodes(wf, ids), 32, 32)

/** Steps are drawn in list order, so the front is the end of the list. */
export function bringToFront(wf: Workflow, ids: ReadonlySet<string>): Workflow {
  return { ...wf, nodes: [...wf.nodes.filter((n) => !ids.has(n.id)), ...wf.nodes.filter((n) => ids.has(n.id))] }
}

export function sendToBack(wf: Workflow, ids: ReadonlySet<string>): Workflow {
  return { ...wf, nodes: [...wf.nodes.filter((n) => ids.has(n.id)), ...wf.nodes.filter((n) => !ids.has(n.id))] }
}

/** Locks the steps, or unlocks them when all of them are locked already. */
export function toggleLock(wf: Workflow, ids: ReadonlySet<string>): Workflow {
  const lock = wf.nodes.some((n) => ids.has(n.id) && !n.locked)
  return { ...wf, nodes: wf.nodes.map((n) => {
    if (!ids.has(n.id)) return n
    if (lock) return { ...n, locked: true }
    const { locked: _gone, ...rest } = n
    return rest
  }) }
}

/** Columns by depth from the steps nothing leads into, rows in each column: the "tidy" button. Notes keep their place. */
export function tidy(wf: Workflow): Workflow {
  const steps = wf.nodes.filter((n) => n.kind !== 'note')
  const depth = new Map<string, number>(steps.map((n) => [n.id, 0]))
  for (let pass = 0; pass < steps.length; pass++) {
    let moved = false
    for (const e of wf.edges) {
      const next = (depth.get(e.from) ?? 0) + 1
      if (depth.has(e.to) && next > (depth.get(e.to) ?? 0) && next < steps.length) { depth.set(e.to, next); moved = true }
    }
    if (!moved) break
  }
  const rows = new Map<number, number>()
  const placed = new Map<string, { x: number; y: number }>()
  for (const n of [...steps].sort((a, b) => a.y - b.y)) {
    const col = depth.get(n.id) ?? 0
    const row = rows.get(col) ?? 0
    rows.set(col, row + 1)
    placed.set(n.id, { x: col * (NODE_W + GAP_X), y: row * (NODE_H + GAP_Y) })
  }
  return { ...wf, nodes: wf.nodes.map((n) => ({ ...n, ...(placed.get(n.id) ?? {}) })) }
}

export interface Box { x: number; y: number; w: number; h: number }

export function bounds(nodes: readonly WfNode[]): Box {
  if (!nodes.length) return { x: 0, y: 0, w: NODE_W, h: NODE_H }
  const xs = nodes.map((n) => n.x)
  const ys = nodes.map((n) => n.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) + NODE_W - x, h: Math.max(...ys) + NODE_H - y }
}

export interface Camera { x: number; y: number; zoom: number }
export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 2

export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

/** The camera that shows every step in a viewport of `w` by `h`, with a margin. */
export function fitCamera(nodes: readonly WfNode[], w: number, h: number, margin = 60): Camera {
  const b = bounds(nodes)
  const zoom = clampZoom(Math.min((w - margin * 2) / b.w, (h - margin * 2) / b.h, 1))
  return { zoom, x: (w - b.w * zoom) / 2 - b.x * zoom, y: (h - b.h * zoom) / 2 - b.y * zoom }
}

/** Zoom around a point on screen (the pointer, or the viewport's middle) so that point stays put. */
export function zoomAt(cam: Camera, zoom: number, px: number, py: number): Camera {
  const z = clampZoom(zoom)
  const wx = (px - cam.x) / cam.zoom
  const wy = (py - cam.y) / cam.zoom
  return { zoom: z, x: px - wx * z, y: py - wy * z }
}

/** A smooth arrow from an output port to an input port. */
export function edgePath(x1: number, y1: number, x2: number, y2: number): string {
  const bend = Math.max(40, Math.abs(x2 - x1) / 2)
  return `M${x1} ${y1} C${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`
}

/** Where a node's ports sit on the board. A condition or review has two outputs: yes above, no below. */
export function portAt(n: WfNode, side: 'in' | 'out', branch?: Branch): { x: number; y: number } {
  if (side === 'in') return { x: n.x, y: n.y + 34 }
  if (branch === 'yes') return { x: n.x + NODE_W, y: n.y + 34 }
  if (branch === 'no') return { x: n.x + NODE_W, y: n.y + 74 }
  return { x: n.x + NODE_W, y: n.y + 34 }
}

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

/** Words for a trigger, the same as the hub's workflow_schedule.describe. */
export function triggerWords(f: Record<string, string>): string {
  if (f.trigger !== 'schedule') return 'Run by hand'
  const at = f.time || '08:00'
  if (f.every === 'hour') return 'Every hour'
  if (f.every === 'weekdays') return `Weekdays at ${at}`
  if (f.every === 'week') return `Every ${(f.day || 'mon').replace(/^./, (c) => c.toUpperCase())} at ${at}`
  return `Every day at ${at}`
}

export function blank(name = 'Untitled workflow'): Workflow {
  return { id: uid(), name, active: false, nodes: [{ ...newNode('trigger', 0, 0) }], edges: [] }
}

/** The attachments step keeps one item per line: "upload:<id>:<name>" for a file sent from the app, a link, or a path. */
export function attachItems(f: Record<string, string>): string[] {
  return (f.items ?? '').split('\n').map((x) => x.trim()).filter(Boolean)
}

export function attachLabel(item: string): { name: string; type: AttachType } {
  if (/^https?:\/\//i.test(item)) {
    try { return { name: new URL(item).hostname.replace(/^www\./, '') + new URL(item).pathname.replace(/\/$/, ''), type: 'link' } } catch { return { name: item, type: 'link' } }
  }
  const name = item.startsWith('upload:') ? item.split(':').slice(2).join(':') : item.split(/[\\/]/).filter(Boolean).pop() ?? item
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
  const type: AttachType = /^(png|jpe?g|gif|webp|heic|bmp|svg)$/.test(ext) ? 'image' : /^(mp4|mov|m4v|webm|mkv|avi)$/.test(ext) ? 'video'
    : /^(mp3|m4a|wav|aac|ogg|flac)$/.test(ext) ? 'audio' : ext ? 'file' : 'folder'
  return { name, type }
}
