/**
 * The live workflow canvas: which bot works on what, for whom, and what passes between them.
 *
 * Built only from the bots' chats the apps already hold: the hub's transcripts plus Hermes' live events
 * (tool.start, message_agent hand-offs, answers, approvals). So the PC, the web app and the iPhone draw the
 * same picture, live, without anything new on the hub. Shared by every app; no React in here.
 *
 * A task starts when you (or Claude/Codex through the bridge) ask a bot for something that needs work: a
 * step, a tool, or a teammate. That bot is the task's lead: it hands parts to teammates with message_agent,
 * gets their answers back, and is the only one that notifies you (the hub's notifier skips turns a teammate's
 * message started). A teammate's turn that answers the lead's message is that teammate's part of the task,
 * and anything it hands on is a branch under it.
 */
import type { Bot, ChatState, Item, ToolItem } from '../types'
import { activityFor } from './chat'

/** What a bot is doing in a task, or how the task as a whole stands. */
export type FlowState = 'working' | 'waiting' | 'needs-you' | 'done' | 'failed' | 'stopped'

export type FlowEventKind = 'asked' | 'received' | 'note' | 'step' | 'sent' | 'answer' | 'reply' | 'approval' | 'error'

/** One thing a bot did or passed on in a task, oldest first. `bot` is the other bot for sent/received/answer. */
export interface FlowEvent {
  id: string
  kind: FlowEventKind
  ts?: number
  text: string
  bot?: string
  state?: 'running' | 'done' | 'error'
  /** The tool a step used (web_search, browser_navigate…), so the Canvas can count actions by kind. */
  tool?: string
  /** The data behind a step: what went in (arguments) and what came out (result), shortened. */
  input?: string
  output?: string
}

/** A bot's part in a task. A bot that takes part twice in one task (asked back) shows twice, keyed by path. */
export interface FlowNode {
  key: string
  profile: string
  parent?: string
  depth: number
  state: FlowState
  events: FlowEvent[]
  steps: number
  /** What it is doing right now ("Searching: lofi beats", "Waiting for Riff"). */
  now?: string
  startedAt?: number
  endedAt?: number
}

/** A hand-off: `from` asked `to` (node keys). `active` while the message or its answer is on its way. */
export interface FlowLink {
  from: string
  to: string
  state: 'active' | 'answered' | 'delivered' | 'failed'
  /** Which way data is moving right now: down to the teammate, or its answer back up. */
  flow?: 'down' | 'up'
  sent: string
  reply?: string
  ts?: number
}

export interface FlowTask {
  id: string
  title: string
  /** The bot that started the workflow: it reports back and sends your notifications. */
  lead: string
  /** Who asked: 'you', or an outside agent / bot handle (claude, codex, or a teammate whose side is not loaded). */
  origin: string
  asked: string
  startedAt: number
  endedAt?: number
  updatedAt: number
  state: FlowState
  nodes: FlowNode[]
  links: FlowLink[]
  steps: number
  /** From the lead's own to-do list when it keeps one, else bots done out of bots taking part. */
  progress?: { done: number; total: number; label: string }
  color: string
}

/** Task colours, in the order new tasks get them: purple first, then yellow, as Owner drew it. */
export const TASK_COLORS = ['#9B6BFF', '#F5C542', '#35C9E8', '#FF6FA8', '#4ED68A', '#FF9F45', '#5B8CFF', '#FF5D5D'] as const

export const ACTIVE: FlowState[] = ['working', 'waiting', 'needs-you']
export const isActive = (state: FlowState) => ACTIVE.includes(state)

/** How long a finished or quiet task stays on the canvas, and when an unanswered hand-off stops counting. */
const KEEP_S = 48 * 3600
/** How long a finished teammate's answer may take to show up in the asking bot's chat. */
const ANSWER_GRACE_S = 90
const STALE_S = 45 * 60
const MAX_DONE = 40
/** A follow-up to the same lead this soon after its task's last activity (or while it still runs) joins that task. */
const MERGE_GAP_S = 120
/** Only older rows than this are skipped when building (speed): 48 h kept plus an hour for late answers. */
const SCAN_S = KEEP_S + 3600
/** The Canvas shows projects: three or more bots, or two bots with real work between them (Owner, 7 Dec: a lights
 *  on/off or a one-to-one chat isn't a project). */
export const PROJECT_MIN_BOTS = 3
export const PAIR_MIN_STEPS = 6
const BUSY = new Set(['sending', 'thinking', 'streaming', 'stopping'])

const short = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? flat.slice(0, max - 1).trimEnd() + '…' : flat
}

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

const FILLER = /^(?:(?:hey|hi|hello|yo|ok(?:ay)?|so|please|pls|now|also|and|then|quick(?:ly)?)\b[\s,!.]*)+/i
const ASK = /^(?:(?:can|could|would|will) you|i (?:want|need|would like) you to|i(?:'d| would) like you to|i want to|i need to|i need|help me(?: to)?|let'?s|go ahead and|try to|start)\s+/i

/** A short name for a task from what was asked: "can you build me a music app with…" → "Build me a music app". */
export function taskTitle(asked: string): string {
  let text = asked
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/(?:[a-z]:[\\/]|~\/|\/(?:Users|home)\/)[^\s"']+/gi, ' ')
    .replace(/@[\w.-]+/g, ' ')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  for (let i = 0; i < 3; i++) text = text.replace(FILLER, '').replace(ASK, '').trim()
  const sentence = text.split(/(?<=[.!?])\s|\n|[;:]\s/)[0] ?? text
  const words = sentence.replace(/[.!?,]+$/, '').split(' ').filter(Boolean)
  if (!words.length) return 'Task'
  let cut = words.slice(0, 6)
  // Never end on a small joining word ("…app with").
  while (cut.length > 2 && /^(?:a|an|the|with|for|to|and|or|of|in|on|at|from|by|my|your|that|this)$/i.test(cut[cut.length - 1]!)) cut = cut.slice(0, -1)
  let title = cut.join(' ')
  if (title.length > 34) title = title.slice(0, 33).replace(/\s+\S*$/, '') || title.slice(0, 33)
  if (cut.length < words.length || title.length < cut.join(' ').length) title += '…'
  return title.charAt(0).toUpperCase() + title.slice(1)
}

interface Turn {
  profile: string
  start: number
  end: number
  kind: 'you' | 'relay' | 'live'
  from?: string
  text: string
  ts?: number
}

const startsTurn = (it: Item) =>
  (it.kind === 'user' && !(it as { fromSteer?: boolean }).fromSteer && !it.steered) ||
  (it.kind === 'incoming' && it.relay === 'request')

/**
 * Cut one bot's chat into turns: each message from you, each request from a teammate or an agent. A live turn
 * a teammate's message started shows its request only once the PC's transcript is reloaded, so `cut` (the time
 * the asking bot sent it) starts a live turn at the first item from then on.
 */
function turnsOf(profile: string, items: Item[], cut?: { ts: number; from: string; text: string }): Turn[] {
  const turns: Turn[] = []
  let cur: Turn | undefined
  let workSinceStart = false
  let liveDone = false
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!
    if (cut && !liveDone && it.ts !== undefined && it.ts >= cut.ts && (!cur || (cur.ts ?? 0) < cut.ts) && !startsTurn(it)) {
      if (cur) cur.end = i
      cur = { profile, start: i, end: items.length, kind: 'live', from: cut.from, text: cut.text, ts: cut.ts }
      turns.push(cur)
      liveDone = true
      workSinceStart = true
      continue
    }
    if (!startsTurn(it)) {
      if (it.kind !== 'meta' && it.kind !== 'user') workSinceStart = true
      continue
    }
    if (it.kind === 'user' && cur?.kind === 'you' && !workSinceStart) {
      // Several messages in a row are one ask.
      cur.text = `${cur.text}\n${it.text}`.trim()
      continue
    }
    if (cur) cur.end = i
    if (it.kind === 'user') cur = { profile, start: i, end: items.length, kind: 'you', text: it.text, ts: it.ts }
    else cur = { profile, start: i, end: items.length, kind: 'relay', from: (it as { from: string }).from, text: (it as { text: string }).text, ts: it.ts }
    if (cut && cur.ts !== undefined && cur.ts >= cut.ts) liveDone = true
    turns.push(cur)
    workSinceStart = false
  }
  // The teammate has started but nothing of the new turn is in its chat yet: an empty live turn, so the busy
  // status belongs to the new request and not to the teammate's last old turn.
  if (cut && !liveDone) turns.push({ profile, start: items.length, end: items.length, kind: 'live', from: cut.from, text: cut.text, ts: cut.ts })
  return turns
}

function stepText(tool: ToolItem, name: (p: string) => string): string {
  return tool.label?.trim() || activityFor(tool.name, tool.args, name)
}

function brief(value: unknown, max: number): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text.trim() ? short(text, max) : undefined
}

interface Outgoing { from: string; turn: Turn; idx: number; to: string; text: string; ts: number; expectsReply: boolean }

/** What one bot did in one turn, as events, plus the hand-offs it made. */
function readTurn(items: Item[], turn: Turn, name: (p: string) => string) {
  const events: FlowEvent[] = []
  const out: Outgoing[] = []
  let steps = 0
  for (let i = turn.start; i < turn.end; i++) {
    const it = items[i]!
    switch (it.kind) {
      case 'user':
        events.push({ id: it.id, kind: 'asked', ts: it.ts, text: it.text, state: 'done' })
        break
      case 'incoming':
        if (it.relay === 'answer') events.push({ id: it.id, kind: 'answer', ts: it.ts, text: it.text, bot: it.from, state: 'done' })
        else events.push({ id: it.id, kind: 'received', ts: it.ts, text: it.text, bot: it.from, state: 'done' })
        break
      case 'meta':
        if (it.variant === 'messaged' && it.bots?.[0]) {
          const tool = items[i + 1]?.kind === 'tool' ? (items[i + 1] as ToolItem) : undefined
          const text = it.text ?? String(tool?.args?.message ?? '')
          events.push({ id: it.id, kind: 'sent', ts: it.ts, text, bot: it.bots[0], state: tool?.status === 'error' ? 'error' : 'done' })
          out.push({ from: turn.profile, turn, idx: i, to: it.bots[0], text, ts: it.ts ?? turn.ts ?? 0, expectsReply: tool?.args?.expects_reply !== false })
        } else if (it.variant === 'notice' && it.text === 'Stopped') {
          events.push({ id: it.id, kind: 'error', ts: it.ts, text: 'Stopped', state: 'error' })
        }
        break
      case 'tool':
        if (it.name === 'message_agent') break
        steps++
        events.push({ id: it.id, kind: 'step', ts: it.ts, text: stepText(it, name), tool: it.name, state: it.status === 'running' ? 'running' : it.status === 'error' ? 'error' : 'done',
          input: brief(it.args && Object.keys(it.args).length ? it.args : undefined, 600), output: brief(it.result, 900) })
        break
      case 'computer':
        steps++
        events.push({ id: it.id, kind: 'step', ts: it.ts, text: it.description, tool: 'computer', state: it.status === 'error' ? 'error' : it.status === 'done' ? 'done' : 'running' })
        break
      case 'assistant':
        if (!it.text.trim()) break
        events.push({ id: it.id, kind: it.interim || it.streaming ? 'note' : 'reply', ts: it.ts, text: it.text, state: it.streaming ? 'running' : 'done' })
        break
      case 'approval':
        events.push({ id: it.id, kind: 'approval', ts: it.ts, text: [it.title, it.detail].filter(Boolean).join(': '), state: it.status === 'open' ? 'running' : it.status === 'denied' ? 'error' : 'done' })
        break
      case 'error':
        events.push({ id: it.id, kind: 'error', ts: it.ts, text: it.text, state: 'error' })
        break
    }
  }
  return { events, out, steps }
}

/** The bot's own state in this turn, before hand-offs are counted. */
function turnState(chat: ChatState | undefined, turn: Turn, events: FlowEvent[], last: boolean): FlowState {
  if (last && chat && BUSY.has(chat.status)) return 'working'
  if (events.some((e) => e.kind === 'approval' && e.state === 'running')) return 'needs-you'
  const end = [...events].reverse().find((e) => e.kind === 'reply' || e.kind === 'error' || e.kind === 'answer')
  if (end?.kind === 'error') return end.text === 'Stopped' ? 'stopped' : 'failed'
  return 'done'
}

/** The task list for the canvas, newest first: tasks still running and the ones finished in the last two days. */
export function buildTasks(bots: Bot[], chats: Record<string, ChatState | undefined>, now = Date.now() / 1000,
  opts: { projectsOnly?: boolean } = {}): FlowTask[] {
  const nameOf = (p: string) => bots.find((b) => b.profile === p)?.name ?? p
  const known = new Set([...bots.map((b) => b.profile), ...Object.keys(chats)])
  const isBot = new Set(bots.map((b) => b.profile))
  // Only the recent part of each chat (a long chat's older rows are never read again), the same array for the
  // whole build so row positions stay valid.
  const recent = new Map<string, Item[]>()
  const itemsOf = (p: string): Item[] => {
    let list = recent.get(p)
    if (list) return list
    const all = chats[p]?.items ?? []
    let from = all.length
    while (from > 0 && ((all[from - 1]!.ts ?? now) >= now - SCAN_S)) from--
    list = from > 0 ? all.slice(from) : all
    recent.set(p, list)
    return list
  }

  // Hand-offs each bot made, to start live turns in teammates whose request isn't in their transcript yet.
  const sentTo = new Map<string, { ts: number; from: string; text: string }[]>()
  const requests = new Map<string, Item[]>()
  for (const p of Object.keys(chats)) {
    for (const it of itemsOf(p)) {
      if (it.kind === 'meta' && it.variant === 'messaged' && it.bots?.[0] && it.ts) {
        const list = sentTo.get(it.bots[0]) ?? []
        list.push({ ts: it.ts, from: p, text: it.text ?? '' })
        sentTo.set(it.bots[0], list)
      } else if (it.kind === 'incoming' && it.relay === 'request') {
        const list = requests.get(p) ?? []
        list.push(it)
        requests.set(p, list)
      }
    }
  }
  const turns = new Map<string, Turn[]>()
  for (const p of known) {
    const chat = chats[p]
    let cut: { ts: number; from: string; text: string } | undefined
    if (chat && BUSY.has(chat.status) && chat.foreignTurn) {
      const pending = (sentTo.get(p) ?? []).filter((s) => now - s.ts < 2 * 3600 &&
        !(requests.get(p) ?? []).some((r) => (r as { from: string }).from === s.from && (r.ts ?? 0) >= s.ts - 30))
      cut = pending.sort((a, b) => b.ts - a.ts)[0]
    }
    turns.set(p, turnsOf(p, itemsOf(p), cut))
  }

  // Each request a teammate got, matched once to the hand-off that sent it (nearest in time). A matched
  // teammate turn is part of the asking bot's task, never a task of its own.
  const matched = new Map<string, Turn>()
  const claimed = new Set<Turn>()
  const outKey = (o: Outgoing) => `${o.from}:${o.idx}`
  for (const [p, list] of turns) {
    for (const t of list) {
      for (const o of readTurn(itemsOf(p), t, nameOf).out) {
        const match = (turns.get(o.to) ?? []).filter((c) => (c.kind === 'relay' || c.kind === 'live') && c.from === o.from &&
          (c.ts ?? 0) >= o.ts - 30 && (c.ts ?? 0) <= o.ts + 3600 && !claimed.has(c))
          .sort((a, b) => Math.abs((a.ts ?? 0) - o.ts) - Math.abs((b.ts ?? 0) - o.ts))[0]
        if (match) { claimed.add(match); matched.set(outKey(o), match) }
      }
    }
  }
  const childTurns = (o: Outgoing): Turn[] => {
    const t = matched.get(outKey(o))
    return t ? [t] : []
  }

  const answerFor = (o: Outgoing) => {
    const items = itemsOf(o.from)
    for (let i = o.idx + 1; i < items.length; i++) {
      const it = items[i]!
      if (it.kind === 'incoming' && it.relay === 'answer' && it.from === o.to) return { reply: it.text, ts: it.ts }
      if (it.kind === 'error' && it.text.includes(`@${o.to}`)) return { failed: true, ts: it.ts }
    }
    return null
  }

  const tasks: FlowTask[] = []
  const ids = new Map<string, number>()
  for (const [p, list] of turns) {
    for (const root of list) {
      if (claimed.has(root) || root.kind === 'live') continue
      if ((root.ts ?? 0) < now - KEEP_S) continue
      // A teammate's turn whose asking bot we can't see (its side not loaded): part of that bot's task, never a
      // second copy of it. Only Claude, Codex or other outside askers start a task in a teammate.
      if (root.kind === 'relay' && root.from && isBot.has(root.from)) continue
      // A relay turn nobody matched: the asking side isn't loaded, or it came from Claude/Codex.
      const origin = root.kind === 'you' ? 'you' : root.from ?? 'you'
      const nodes: FlowNode[] = []
      const links: FlowLink[] = []
      const visit = (profile: string, own: Turn[], parent: string | undefined, depth: number, path: string, received?: Outgoing) => {
        const key = parent ? `${path}>${profile}` : profile
        const chat = chats[profile]
        const lastTurn = (turns.get(profile) ?? []).at(-1)
        const events: FlowEvent[] = []
        const outs: Outgoing[] = []
        let steps = 0
        let state: FlowState = own.length ? 'done' : 'waiting'
        for (const t of own) {
          const read = readTurn(itemsOf(profile), t, nameOf)
          if (t.kind === 'live') events.push({ id: `${key}-in`, kind: 'received', ts: t.ts, text: t.text, bot: t.from, state: 'done' })
          events.push(...read.events)
          outs.push(...read.out)
          steps += read.steps
          state = turnState(chat, t, read.events, t === lastTurn)
        }
        const node: FlowNode = { key, profile, parent, depth, state, events, steps, startedAt: own[0]?.ts ?? received?.ts }
        nodes.push(node)
        // Hand-offs, one branch per teammate (two messages to the same teammate are one branch).
        const branches = new Map<string, { outs: Outgoing[]; turns: Turn[] }>()
        for (const o of outs) {
          const b = branches.get(o.to) ?? { outs: [], turns: [] }
          b.outs.push(o)
          b.turns.push(...(depth < 5 ? childTurns(o) : []))
          branches.set(o.to, b)
        }
        let waiting: string | undefined
        for (const [to, b] of branches) {
          const childKey = `${key}>${to}`
          const childBusy = b.turns.some((t) => t === (turns.get(to) ?? []).at(-1) && BUSY.has(chats[to]?.status ?? 'idle'))
          let linkState: FlowLink['state'] = 'delivered'
          let flow: FlowLink['flow']
          let reply: string | undefined
          // The teammate's own last answer, once its turn has ended. Its answer normally comes back to the asking
          // bot within seconds; when that copy never shows up (not delivered, or not loaded), the teammate's own
          // reply closes the hand-off after a short wait instead of leaving the task waiting on a bot that's done.
          const lastChild = !childBusy ? b.turns.at(-1) : undefined
          const childReply = lastChild
            ? [...readTurn(itemsOf(to), lastChild, nameOf).events].reverse().find((e) => e.kind === 'reply' && e.state === 'done')
            : undefined
          for (const o of b.outs) {
            const got = answerFor(o)
            if (got?.failed) linkState = 'failed'
            else if (got) { linkState = 'answered'; reply = got.reply }
            else if (childReply && now - (childReply.ts ?? now) >= ANSWER_GRACE_S) { linkState = 'answered'; reply = childReply.text }
            else if (o.expectsReply && (childBusy || now - o.ts < STALE_S)) {
              linkState = 'active'
              const childDone = b.turns.length > 0 && !childBusy
              flow = childDone ? 'up' : 'down'
            }
          }
          if (linkState === 'active') waiting ??= to
          links.push({ from: key, to: childKey, state: linkState, flow, sent: b.outs.map((o) => o.text).filter(Boolean).join('\n\n'), reply, ts: b.outs[0]?.ts })
          visit(to, b.turns, key, depth + 1, key, b.outs[0])
        }
        if (state === 'done' && waiting) state = 'waiting'
        // Sent but not picked up yet (or its turn isn't loaded): waiting while an answer is still expected.
        if (!own.length && received) state = received.expectsReply && now - received.ts < STALE_S ? 'waiting' : 'done'
        node.state = state
        const running = [...events].reverse().find((e) => e.state === 'running' && (e.kind === 'step' || e.kind === 'note' || e.kind === 'approval'))
        node.now = state === 'working' ? (running?.kind === 'step' ? running.text : chat?.activity ?? 'Thinking')
          : state === 'needs-you' ? 'Needs your OK'
          : state === 'waiting' ? (waiting ? `Waiting for ${nameOf(waiting)}` : 'Got the message')
          : state === 'failed' ? 'Stopped with an error' : state === 'stopped' ? 'Stopped'
          : steps ? `Done · ${steps} step${steps === 1 ? '' : 's'}` : 'Done'
        const lastTs = [...events].reverse().find((e) => e.ts)?.ts
        if (!isActive(state)) node.endedAt = lastTs
      }
      visit(p, [root], undefined, 0, '')
      const hasWork = nodes.length > 1 || nodes.some((n) => n.steps > 0 || n.events.some((e) => e.kind === 'approval'))
      if (!hasWork) continue
      const states = nodes.map((n) => n.state)
      const lead = nodes[0]!
      const state: FlowState = states.includes('working') ? 'working' : states.includes('needs-you') ? 'needs-you'
        : states.includes('waiting') ? 'waiting' : lead.state
      const steps = nodes.reduce((sum, n) => sum + n.steps, 0)
      const allTs = nodes.flatMap((n) => n.events.map((e) => e.ts ?? 0))
      const updatedAt = Math.max(root.ts ?? 0, ...allTs)
      let progress: FlowTask['progress']
      const todos = chats[p]?.todos
      if (lead.state === 'working' && root === list.at(-1) && todos?.length) {
        const done = todos.filter((t) => /complete|done/i.test(t.status)).length
        progress = { done, total: todos.length, label: `${done} of ${todos.length} steps` }
      } else if (nodes.length > 1) {
        const done = nodes.filter((n) => !isActive(n.state)).length
        progress = { done, total: nodes.length, label: `${done} of ${nodes.length} bots done` }
      }
      const base = `${p}:${hash(root.text.slice(0, 200))}`
      const n = (ids.get(base) ?? 0) + 1
      ids.set(base, n)
      tasks.push({
        id: n > 1 ? `${base}:${n}` : base, title: taskTitle(root.text), lead: p, origin, asked: root.text,
        startedAt: root.ts ?? now, endedAt: isActive(state) ? undefined : updatedAt, updatedAt, state, nodes, links, steps, progress, color: '',
      })
    }
  }
  const shared = mergeFollowUps(tasks).filter((t) => opts.projectsOnly === false || isProject(t))
  shared.sort((a, b) => b.startedAt - a.startedAt)
  const active = shared.filter((t) => isActive(t.state))
  const done = shared.filter((t) => !isActive(t.state)).slice(0, MAX_DONE)
  return assignColors([...active, ...done].sort((a, b) => b.startedAt - a.startedAt))
}

/** Big enough for the Canvas: see PROJECT_MIN_BOTS. */
export function isProject(task: FlowTask): boolean {
  const bots = new Set(task.nodes.map((n) => n.profile)).size
  return bots >= PROJECT_MIN_BOTS || (bots === 2 && task.steps >= PAIR_MIN_STEPS)
}

const RANK: Record<FlowState, number> = { 'needs-you': 5, working: 4, waiting: 3, failed: 2, stopped: 1, done: 0 }

/**
 * One task per piece of work: a message to the same lead while its task still runs, or right after it ended
 * ("again", "also add…"), joins that task. Its bots are merged by place in the tree, so a teammate asked twice is
 * one bubble with both rounds, not two copies of the same task.
 */
function mergeFollowUps(tasks: FlowTask[]): FlowTask[] {
  const out: FlowTask[] = []
  const lastOf = new Map<string, FlowTask>()
  for (const task of [...tasks].sort((a, b) => a.startedAt - b.startedAt)) {
    const prev = lastOf.get(task.lead)
    if (prev && prev.origin === task.origin && task.startedAt <= (prev.endedAt ?? Infinity) + MERGE_GAP_S) {
      joinInto(prev, task)
      continue
    }
    out.push(task)
    lastOf.set(task.lead, task)
  }
  return out
}

function joinInto(a: FlowTask, b: FlowTask) {
  for (const node of b.nodes) {
    const same = a.nodes.find((n) => n.key === node.key)
    if (!same) { a.nodes.push(node); continue }
    same.events = [...same.events, ...node.events]
    same.steps += node.steps
    same.state = node.state
    same.now = node.now
    same.endedAt = node.endedAt
    same.startedAt = Math.min(same.startedAt ?? Infinity, node.startedAt ?? Infinity)
    if (!Number.isFinite(same.startedAt)) same.startedAt = undefined
  }
  for (const link of b.links) {
    const same = a.links.find((l) => l.from === link.from && l.to === link.to)
    if (!same) { a.links.push(link); continue }
    same.sent = [same.sent, link.sent].filter(Boolean).join('\n\n')
    same.state = link.state
    same.flow = link.flow
    same.reply = link.reply ?? same.reply
  }
  a.steps += b.steps
  a.asked = `${a.asked}\n\n${b.asked}`.trim()
  a.updatedAt = Math.max(a.updatedAt, b.updatedAt)
  const states = a.nodes.map((n) => n.state)
  a.state = isActive(b.state) || states.some(isActive)
    ? states.reduce<FlowState>((best, st) => (RANK[st] > RANK[best] ? st : best), 'done')
    : b.state
  a.endedAt = isActive(a.state) ? undefined : Math.max(a.endedAt ?? 0, b.endedAt ?? 0) || b.endedAt
  if (b.progress && isActive(b.state)) a.progress = b.progress
  else if (a.nodes.length > 1) {
    const done = a.nodes.filter((n) => !isActive(n.state)).length
    a.progress = { done, total: a.nodes.length, label: `${done} of ${a.nodes.length} bots done` }
  }
}

/** Colours already given out in this app session, so a running task keeps its colour when an older one ends. */
const GIVEN = new Map<string, string>()

/**
 * A colour per task that stays the same while the task lives. Running tasks take the palette in the order they
 * started (the first is purple, the next yellow, ...), never a colour another running task has. A finished task
 * keeps the colour it had; one never seen running gets a colour from its id.
 */
export function assignColors(tasks: FlowTask[]): FlowTask[] {
  const taken = new Set<string>()
  const byStart = [...tasks].sort((a, b) => a.startedAt - b.startedAt)
  const running = byStart.filter((t) => isActive(t.state))
  // Tasks that already have a colour keep it; then the new ones take the first free colour.
  for (const task of running) {
    const had = GIVEN.get(task.id)
    if (had && !taken.has(had)) { taken.add(had); task.color = had }
  }
  for (const task of running) {
    if (task.color) continue
    const color = TASK_COLORS.find((c) => !taken.has(c)) ?? TASK_COLORS[hash(task.id) % TASK_COLORS.length]!
    taken.add(color)
    GIVEN.set(task.id, color)
    task.color = color
  }
  for (const task of byStart) {
    if (isActive(task.state)) continue
    task.color = GIVEN.get(task.id) ?? TASK_COLORS[hash(task.id) % TASK_COLORS.length]!
  }
  if (GIVEN.size > 400) for (const id of [...GIVEN.keys()].slice(0, 200)) GIVEN.delete(id)
  return tasks
}

/** The running tasks each bot has a part in right now (for the rings around its bubble). */
export function tasksByBot(tasks: FlowTask[]): Record<string, FlowTask[]> {
  const out: Record<string, FlowTask[]> = {}
  for (const task of tasks) {
    if (!isActive(task.state)) continue
    const seen = new Set<string>()
    for (const node of task.nodes) {
      if (!isActive(node.state) || seen.has(node.profile)) continue
      seen.add(node.profile)
      ;(out[node.profile] ??= []).push(task)
    }
  }
  return out
}

/** Every task a bot took part in, running ones first, then newest. */
export function tasksOfBot(tasks: FlowTask[], profile: string): FlowTask[] {
  return tasks.filter((t) => t.nodes.some((n) => n.profile === profile))
    .sort((a, b) => Number(isActive(b.state)) - Number(isActive(a.state)) || b.startedAt - a.startedAt)
}

/** The newest things that happened in a task, across all its bots, for the live feed under its tree. */
/** What the canvas shows under a running task: the work moving between bots (steps, messages sent and received,
 *  approvals, problems), not the bots' chat replies, which stay in the detail sheet (Owner, 7 Dec: too noisy). */
export const ACTIVITY: FlowEvent['kind'][] = ['step', 'sent', 'received', 'approval', 'error']

export function latestEvents(task: FlowTask, count = 3, kinds?: FlowEvent['kind'][]): { node: FlowNode; event: FlowEvent }[] {
  const all = task.nodes.flatMap((node) => node.events.filter((e) => e.kind !== 'asked' && (!kinds || kinds.includes(e.kind))).map((event, at) => ({ node, event, at })))
  // Same second: a bot that is working now goes first, then the later event of a bot.
  all.sort((a, b) => (b.event.ts ?? 0) - (a.event.ts ?? 0)
    || Number(b.node.state === 'working') - Number(a.node.state === 'working') || b.at - a.at)
  return all.slice(0, count).map(({ node, event }) => ({ node, event }))
}

/** One line for an event, naming the other bot ("→ Riff: write the hook"). */
export function eventLine(event: FlowEvent, name: (profile: string) => string, max = 90): string {
  switch (event.kind) {
    case 'asked': return `You: ${short(event.text, max)}`
    case 'received': return `From ${event.bot ? name(event.bot) : 'a teammate'}: ${short(event.text, max)}`
    case 'sent': return `To ${event.bot ? name(event.bot) : 'a teammate'}: ${short(event.text, max)}`
    case 'answer': return `${event.bot ? name(event.bot) : 'Teammate'} answered: ${short(event.text, max)}`
    case 'reply': return `Replied: ${short(event.text, max)}`
    case 'note': return short(event.text, max)
    case 'approval': return `Asked you: ${short(event.text, max)}`
    case 'error': return short(event.text, max)
    default: return short(event.text, max)
  }
}

/** "4 min", "1 h 5 min": how long a task or a bot's part has run. */
export function duration(from?: number, to?: number): string {
  if (!from) return ''
  const s = Math.max(0, Math.round((to ?? Date.now() / 1000) - from))
  if (s < 60) return `${s} s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
}

export const STATE_LABEL: Record<FlowState, string> = {
  working: 'Working', waiting: 'Waiting', 'needs-you': 'Needs you', done: 'Done', failed: 'Failed', stopped: 'Stopped',
}
