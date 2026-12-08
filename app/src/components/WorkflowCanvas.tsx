/**
 * The Canvas on the PC, the Mac and the web app (redesigned 8 Dec 2026 for a PC screen: Owner found the first
 * desktop version sparse and poorly arranged; he wants the bots and their results aligned together, showing
 * actions, doings and results rather than chat lists, on black, with solid rounded lines and a pulse in the
 * task's colour).
 *
 * - Nothing running: every bot floats as a bubble (the same drift as the iPhone).
 * - A task running: idle bots glide into a small row at the top; each running task is a block across the page
 *   (name, progress, then its flow from left to right). Every bot in the flow has its card beside it: what it is
 *   doing now, what came out, or what went wrong, and what it did (3 searches, 2 pages...). Lines run from the
 *   bot that asked to the teammate; while a message or an answer is on its way a pulse runs along the line, and
 *   working bots breathe on the same beat. A chart a bot drew, or someone waiting for your OK, sits beside the
 *   flow. Positions: lib/canvasFlow.ts.
 * - Finished tasks are tiles below. A task opens its page (result, chart, the same flow with more of each card);
 *   a bot opens its own side of the work, with its activity.
 *
 * Everything comes from the bots' chats the app already holds (lib/workflow.ts), like on the iPhone.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import {
  ArrowDown, ArrowLeft, ArrowUp, ArrowUpRight, BarChart3, Brain, Check, ChevronDown, ChevronRight, ClipboardList, Clock, Code,
  CornerUpLeft, Ellipsis, Eye, File, Globe, Hand, MessageSquare, Monitor, Search, Shapes, TriangleAlert, User, Wrench,
} from 'lucide-react'
import type { Bot } from '../types'
import { WIRE_RADIUS, roundedPath, type Placed, type Wire } from '../lib/canvasLayout'
import { layoutDesk, layoutFlow, type FlowCard } from '../lib/canvasFlow'
import { actionKind, gist, nodeStory, taskStory, withoutCanvas, type ActionKind } from '../lib/canvasStory'
import { buildTasks, duration, isActive, STATE_LABEL, tasksByBot, tasksOfBot, type FlowEvent, type FlowNode, type FlowState, type FlowTask } from '../lib/workflow'
import { useGroove } from '../lib/store'
import { usePhoneBackDismiss } from '../lib/phoneBack'
import { Avatar } from './Avatar'
import { CanvasChart } from './CanvasChart'
import '../styles/canvas.css'

type Focus = { task: string } | { profile: string; project?: string }
type BotMap = Map<string, Bot>
type Select = (focus: Focus) => void

/** One beat for everything that moves: the pulses on the lines and the glow of a working bot (as on the iPhone). */
const BEAT = 1800
/** A bot's card in a running task's flow, and on a task's page (one more line of text). */
const DESK_ROW = 116
const PAGE_ROW = 140
const SIDE_W = 340
const ASK_H = 84
const CHART_H = 200
const TILES_FIRST = 8
const TILES_STEP = 16

const ACTION_ICONS = {
  search: Search, web: Globe, file: File, code: Code, memory: Brain, look: Eye,
  plan: ClipboardList, computer: Monitor, app: Shapes, other: Wrench,
} satisfies Record<ActionKind, typeof Search>

const EVENT_ICONS = {
  asked: User, received: ArrowDown, sent: ArrowUp, answer: CornerUpLeft, step: Wrench,
  note: MessageSquare, reply: Check, approval: Hand, error: TriangleAlert,
} satisfies Record<FlowEvent['kind'], typeof Search>

const taskColor = (task: FlowTask) => ({ '--task-color': task.color }) as CSSProperties
const nameIn = (roster: BotMap) => (profile: string) => (profile === 'you' ? 'you' : roster.get(profile)?.name ?? profile)
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** "14:05" today, else "7 Dec". */
function when(ts?: number): string {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

/** The colour of a state: the task's while working, amber when it needs you, red when it failed, green when done. */
function stateTint(state: FlowState, color: string): string {
  if (state === 'needs-you') return 'var(--warn)'
  if (state === 'failed') return 'var(--danger)'
  if (state === 'stopped') return 'var(--text-3)'
  return isActive(state) ? color : 'var(--success)'
}

function readTasks() {
  const { bots, chats } = useGroove.getState()
  return buildTasks(bots, chats)
}

/** Subscribe only while this page is mounted. Coalesce streamed words; deadlines also elapse during quiet turns. */
function useCanvasTasks() {
  const [tasks, setTasks] = useState(readTasks)
  useEffect(() => {
    let timer = 0
    let tick = 0
    const rebuild = () => {
      clearTimeout(timer)
      clearTimeout(tick)
      timer = 0
      if (document.hidden) return
      const next = readTasks()
      setTasks(next)
      if (next.length) tick = window.setTimeout(rebuild, next.some((t) => isActive(t.state)) ? 5000 : 60000)
    }
    const stop = useGroove.subscribe((s, prev) => {
      if (!document.hidden && !timer && (s.chats !== prev.chats || s.bots !== prev.bots)) timer = window.setTimeout(rebuild, 400)
    })
    rebuild()
    document.addEventListener('visibilitychange', rebuild)
    return () => { stop(); clearTimeout(timer); clearTimeout(tick); document.removeEventListener('visibilitychange', rebuild) }
  }, [])
  return tasks
}

function useWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(Math.floor(el.getBoundingClientRect().width))
    const obs = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)))
    obs.observe(el)
    return () => obs.disconnect()
  }, [ref])
  return width
}

function StatePill({ state, color }: { state: FlowState; color: string }) {
  return <span className="wf-pill" style={{ '--pill': stateTint(state, color) } as CSSProperties}><i />{STATE_LABEL[state]}</span>
}

/** What a bot's card says: what it is doing, what came out, or what went wrong. Never its chat text. */
function nodeLine(node: FlowNode): { text?: string; tone: 'doing' | 'result' | 'problem' | 'quiet'; kind?: ActionKind } {
  const story = nodeStory(node)
  if (node.state === 'needs-you') {
    const ask = [...node.events].reverse().find((e) => e.kind === 'approval' && e.state === 'running')
    return { text: ask ? gist(ask.text, 160) : 'Needs your OK', tone: 'problem' }
  }
  if (isActive(node.state)) {
    const step = [...node.events].reverse().find((e) => e.kind === 'step')
    return story.doing ? { text: story.doing, tone: node.state === 'working' ? 'doing' : 'quiet', kind: step ? actionKind(step) : undefined }
      : { text: node.now ?? STATE_LABEL[node.state], tone: 'quiet' }
  }
  if (story.result) return { text: story.result, tone: 'result' }
  if (node.state === 'failed' || node.state === 'stopped') {
    const error = [...node.events].reverse().find((e) => e.kind === 'error')
    return { text: error ? gist(error.text, 160) : STATE_LABEL[node.state], tone: 'problem' }
  }
  return { text: undefined, tone: 'quiet' }
}

/** What a bot did, as small chips: "3 searches", "2 pages", "1 message", and its chart's name. */
function Chips({ node, max = 3 }: { node: FlowNode; max?: number }) {
  const story = nodeStory(node)
  const sent = node.events.filter((e) => e.kind === 'sent').length
  if (!story.actions.length && !sent && !story.chart) return null
  return <span className="wf-chips">
    {story.actions.slice(0, max).map((action) => {
      const Icon = ACTION_ICONS[action.kind]
      return <small key={action.kind}><Icon size={12} aria-hidden />{action.label}</small>
    })}
    {sent > 0 && <small><ArrowUp size={12} aria-hidden />{sent} message{sent === 1 ? '' : 's'}</small>}
    {story.chart && <small><BarChart3 size={12} aria-hidden />{story.chart.title || 'Chart'}</small>}
  </span>
}

/** A bot's card in a flow: its name, who asked it, its state, what it is doing or what came out, its actions. */
function NodeCard({ card, task, node, name, select }: { card: FlowCard; task: FlowTask; node: FlowNode; name: (p: string) => string; select: Select }) {
  const parent = node.parent ? task.nodes.find((n) => n.key === node.parent) : undefined
  const role = parent ? `Asked by ${name(parent.profile)}` : task.origin === 'you' ? 'Lead' : `Lead · for ${name(task.origin)}`
  const line = nodeLine(node)
  const Icon = line.kind ? ACTION_ICONS[line.kind] : undefined
  const style = { left: card.x, top: card.y, width: card.w, height: card.h, ...taskColor(task), '--tint': stateTint(node.state, task.color) } as CSSProperties
  return <button className={`wf-card wf-tone-${line.tone}`} style={style} onClick={() => select({ profile: node.profile, project: task.id })}
    aria-label={`${name(node.profile)}, ${role}, ${STATE_LABEL[node.state]}${line.text ? `: ${line.text}` : ''}`}>
    <span className="wf-card-head">
      <strong>{name(node.profile)}</strong>
      <small>{role}</small>
      <StatePill state={node.state} color={task.color} />
    </span>
    {line.text && <span className="wf-card-text">{Icon && <Icon size={13} aria-hidden />}{line.tone === 'doing' && !Icon && <Ellipsis size={13} aria-hidden />}{line.text}</span>}
    <Chips node={node} />
  </button>
}

/** The coloured parts of the ring around a bot: one per running task it has a part in. */
function Ring({ colors }: { colors: string[] }) {
  if (!colors.length) return null
  const r = 47
  const c = 2 * Math.PI * r
  const gap = colors.length > 1 ? 9 : 0
  const part = c / colors.length
  return <svg className="wf-ring" viewBox="0 0 100 100" aria-hidden>
    {colors.map((color, i) => <circle key={i} cx="50" cy="50" r={r} stroke={color} strokeWidth="3" fill="none" strokeLinecap="round"
      strokeDasharray={`${Math.max(1, part - gap)} ${c}`} strokeDashoffset={-part * i} transform="rotate(-90 50 50)" />)}
  </svg>
}

/**
 * One bot. It glides between its floating spot, the dock and its place in a flow (the same key keeps the same
 * element), floats on the iPhone's 2D loop while idle, and breathes in its task's colour while it works.
 */
function Face({ spot, bot, node, rings, unread, select }: { spot: Placed; bot?: Bot; node?: FlowNode; rings: string[]; unread: boolean; select: Select }) {
  const drift = useRef<HTMLSpanElement>(null)
  const name = bot?.name ?? spot.profile
  const loop = spot.mode === 'float' ? spot.drift : undefined
  useEffect(() => {
    const el = drift.current
    if (!el || !loop || reduced() || typeof el.animate !== 'function') return
    const frames = Array.from({ length: 25 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2 + loop.phase
      const fx = Math.sin(a) * loop.dx
      const fy = Math.sin(a * 2 + 1) * loop.dy * 0.6 + Math.cos(a) * loop.dy * 0.4
      return { transform: `translate(${fx.toFixed(1)}px, ${fy.toFixed(1)}px)` }
    })
    const anim = el.animate(frames, { duration: loop.ms, iterations: Infinity, easing: 'linear' })
    return () => anim.cancel()
  }, [loop])
  const working = node?.state === 'working'
  const color = rings[0] ?? 'var(--line-strong)'
  const style = { transform: `translate(${spot.x}px, ${spot.y}px)`, width: spot.size, height: spot.size, '--task-color': color, '--beat': BEAT + 'ms' } as CSSProperties
  const label = `${name}${node ? `, ${STATE_LABEL[node.state]}` : ''}${rings.length > 1 ? `, ${rings.length} tasks` : ''}`
  return <button className={`wf-face wf-${spot.mode}${working ? ' wf-working' : ''}`} style={style} title={name} aria-label={`${label}. Show on Canvas`}
    onClick={() => select(spot.task ? { profile: spot.profile, project: spot.task } : { profile: spot.profile })}>
    <span className="wf-drift" ref={drift}>
      <span className="wf-glow" aria-hidden />
      <span className="wf-bubble">{bot ? <Avatar bot={bot} size={64} /> : <span className="wf-initial">{name.slice(0, 1)}</span>}</span>
      <Ring colors={rings} />
      {rings.length > 1 && spot.mode !== 'dock' && <span className="wf-count" style={{ background: rings[1] }}>{rings.length}</span>}
      {node?.state === 'needs-you' && <span className="wf-badge"><Hand size={12} aria-hidden /></span>}
      {unread && spot.mode !== 'dock' && <span className="wf-unread" aria-hidden />}
      {spot.mode === 'float' && <span className="wf-tag">{name}</span>}
    </span>
  </button>
}

/** A pulse of light running along a line from the bot that sent to the one that gets it, then resting. */
function Pulse({ wire, delay }: { wire: Wire; delay: number }) {
  const d = wire.flow === 'up' ? roundedPath([...wire.points].reverse(), WIRE_RADIUS) : wire.d
  const dash = Math.min(70, Math.max(26, wire.length * 0.35))
  const style = { '--len': wire.length.toFixed(1) + 'px', '--dash': dash.toFixed(1) + 'px', animationDelay: delay + 'ms', animationDuration: BEAT + 'ms' } as CSSProperties
  return <>
    <path className="wf-pulse wf-halo" d={d} stroke={wire.color} style={style} />
    <path className="wf-pulse" d={d} stroke={wire.color} style={style} />
  </>
}

function Wires({ wires, run }: { wires: Wire[]; run: boolean }) {
  // One group per state, so lines that share a stretch don't get darker where they overlap.
  const groups = (['delivered', 'answered', 'active', 'failed'] as const).map((state) => [state, wires.filter((w) => w.state === state)] as const)
  return <svg className="wf-wires" aria-hidden>
    {groups.map(([state, list]) => list.length ? <g key={state} className={`wf-lines wf-lines-${state}`}>
      {list.map((w) => <path key={w.key} d={w.d} stroke={state === 'failed' ? 'var(--danger)' : w.color} />)}
    </g> : null)}
    {run && wires.filter((w) => w.state === 'active').map((w, i) => <Pulse key={w.key} wire={w} delay={(i % 3) * (BEAT / 3)} />)}
  </svg>
}

/** The cards and faces of one flow, keyed so a bot keeps its element (and glides) as the layout changes. */
function useNodeOf(tasks: FlowTask[], cards: FlowCard[]) {
  return useMemo(() => {
    const byId = new Map(tasks.map((t) => [t.id, t]))
    const out = new Map<string, { task: FlowTask; node: FlowNode }>()
    for (const card of cards) {
      const task = byId.get(card.task)
      const node = task?.nodes.find((n) => n.key === card.node)
      if (task && node) out.set(card.key, { task, node })
    }
    return out
  }, [tasks, cards])
}

/** A running task's name over its flow: how far along it is, for how long. Opens the task. */
function TaskHead({ task, x, y, width, select }: { task: FlowTask; x: number; y: number; width: number; select: Select }) {
  const busy = task.state === 'working'
  const meta = [busy && task.progress?.label ? task.progress.label : STATE_LABEL[task.state], duration(task.startedAt, task.endedAt)].filter(Boolean).join(' · ')
  const done = task.progress ? Math.max(6, (task.progress.done / Math.max(1, task.progress.total)) * 100) : 100
  return <button id={`wf-task-${task.id}`} className="wf-head" style={{ left: x, top: y, width, ...taskColor(task) }} onClick={() => select({ task: task.id })}>
    <span className="wf-head-row">
      <i className={busy ? 'wf-dot live' : 'wf-dot'} />
      <strong>{task.title}</strong>
      <small>{meta}</small>
      <ChevronRight size={16} aria-hidden />
    </span>
    <span className="wf-progress"><span style={{ width: done + '%', opacity: task.progress ? 1 : 0.3 }} /></span>
  </button>
}

/** Beside a running task's flow: someone waiting for your OK (opens that bot's chat), and the chart a bot drew. */
function SideCard({ task, x, y, width, name }: { task: FlowTask; x: number; y: number; width: number; name: (p: string) => string }) {
  const asking = task.nodes.find((n) => n.state === 'needs-you')
  const ask = asking ? [...asking.events].reverse().find((e) => e.kind === 'approval' && e.state === 'running') : undefined
  const chart = taskStory(task).chart
  return <div className="wf-side" style={{ left: x, top: y, width, ...taskColor(task) }}>
    {asking && <button className="wf-ask" onClick={() => void useGroove.getState().openBot(asking.profile)}>
      <span className="wf-ask-icon"><Hand size={16} aria-hidden /></span>
      <span><strong>{name(asking.profile)} needs your OK</strong><small>{ask ? gist(ask.text, 120) : 'Open the chat to answer'}</small></span>
      <ArrowUpRight size={16} aria-hidden />
    </button>}
    {chart && <div className="wf-side-chart"><CanvasChart chart={chart} color={task.color} /></div>}
  </div>
}

function sideOf(task: FlowTask) {
  const asking = task.nodes.some((n) => n.state === 'needs-you')
  const chart = !!taskStory(task).chart
  if (!asking && !chart) return undefined
  return { width: SIDE_W, height: (asking ? ASK_H : 0) + (asking && chart ? 12 : 0) + (chart ? CHART_H : 0) }
}

/** The live part of the Canvas: floating bots, or the dock and one block per running task. */
function Desk({ tasks, roster, select }: { tasks: FlowTask[]; roster: BotMap; select: Select }) {
  const ref = useRef<HTMLDivElement>(null)
  const width = useWidth(ref)
  const unread = useGroove((s) => s.unread)
  const name = useMemo(() => nameIn(roster), [roster])
  const visible = useMemo(() => [...roster.values()].filter((b) => !b.hidden).map((b) => b.profile), [roster])
  const load = useMemo(() => tasksByBot(tasks), [tasks])
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])
  const layout = useMemo(() => width ? layoutDesk({ width, height: Math.min(560, Math.max(300, visible.length * 46)), bots: visible, tasks, rowH: DESK_ROW, side: sideOf }) : null,
    [width, visible, tasks])
  const nodeOf = useNodeOf(tasks, layout?.cards ?? [])
  const run = !reduced()
  return <div className="wf-desk" ref={ref} style={{ height: layout?.height ?? 300 }}>
    {layout && <>
      {layout.dock && <div className="wf-dock" style={{ left: layout.dock.x - 8, top: layout.dock.y - 6, width: layout.dock.width + 16, height: layout.dock.height + 12 }} />}
      <Wires wires={layout.wires} run={run} />
      {layout.blocks.map((block) => {
        const task = byId.get(block.task)
        if (!task) return null
        return <div key={block.task} className="wf-block">
          <TaskHead task={task} x={block.x} y={block.y} width={block.width} select={select} />
          {block.side && <SideCard task={task} x={block.side.x} y={block.side.y} width={block.side.width} name={name} />}
        </div>
      })}
      {layout.cards.map((card) => {
        const found = nodeOf.get(card.key)
        return found ? <NodeCard key={card.key} card={card} task={found.task} node={found.node} name={name} select={select} /> : null
      })}
      {layout.nodes.map((spot) => {
        const found = nodeOf.get(spot.key)
        const rings = found ? [found.task.color, ...(load[spot.profile] ?? []).map((t) => t.color).filter((c) => c !== found.task.color)] : (load[spot.profile] ?? []).map((t) => t.color)
        return <Face key={spot.key} spot={spot} bot={roster.get(spot.profile)} node={found?.node} rings={rings} unread={!!unread[spot.profile]} select={select} />
      })}
      {!layout.nodes.length && <p className="empty-note">Your bots will appear here.</p>}
    </>}
  </div>
}

/** A task's flow on its own page: the same layout, cards with one more line, centred when narrower than the page. */
function FlowGraph({ task, roster, select }: { task: FlowTask; roster: BotMap; select: Select }) {
  const ref = useRef<HTMLDivElement>(null)
  const width = useWidth(ref)
  const name = useMemo(() => nameIn(roster), [roster])
  const graph = useMemo(() => {
    if (!width) return null
    const first = layoutFlow(task, 0, 0, width, { rowH: PAGE_ROW })
    const x0 = first.mode === 'columns' ? Math.max(0, Math.floor((width - first.width) / 2)) : 0
    return x0 ? layoutFlow(task, x0, 0, width - x0, { rowH: PAGE_ROW }) : first
  }, [task, width])
  const nodeOf = useNodeOf([task], graph?.cards ?? [])
  return <div className="wf-graph" ref={ref} style={{ height: graph?.height ?? PAGE_ROW }}>
    {graph && <>
      <Wires wires={graph.wires} run={isActive(task.state) && !reduced()} />
      {graph.cards.map((card) => {
        const found = nodeOf.get(card.key)
        return found ? <NodeCard key={card.key} card={card} task={task} node={found.node} name={name} select={select} /> : null
      })}
      {graph.nodes.map((spot) => {
        const found = nodeOf.get(spot.key)
        return <Face key={spot.key} spot={spot} bot={roster.get(spot.profile)} node={found?.node} rings={[task.color]} unread={false} select={select} />
      })}
    </>}
  </div>
}

/** The task's name, state, numbers and progress. */
function TaskTop({ task, big, onOpen }: { task: FlowTask; big?: boolean; onOpen?: () => void }) {
  const bots = new Set(task.nodes.map((n) => n.profile)).size
  const meta = [`${bots} bot${bots === 1 ? '' : 's'}`, task.steps ? `${task.steps} step${task.steps === 1 ? '' : 's'}` : '', duration(task.startedAt, task.endedAt), when(task.startedAt)]
  const inner = <>
    <span className="wf-top-row">
      <i style={{ background: task.color }} />
      <span className={big ? 'wf-title-big' : 'wf-title'}>{task.title}</span>
      {onOpen && <ChevronRight size={16} aria-hidden />}
    </span>
    <span className="wf-top-meta"><StatePill state={task.state} color={task.color} /><small>{meta.filter(Boolean).join(' · ')}</small></span>
    {task.progress && <span className="wf-progress"><span style={{ width: Math.max(4, (task.progress.done / Math.max(1, task.progress.total)) * 100) + '%' }} /></span>}
  </>
  return onOpen ? <button className="wf-top" style={taskColor(task)} onClick={onOpen}>{inner}</button> : <header className="wf-top" style={taskColor(task)}>{inner}</header>
}

/** Text that folds to a few lines, with More / Less when it is longer. */
function Folded({ text, lines, className }: { text: string; lines: number; className?: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > lines * 90 || text.split('\n').length > lines
  return <div className={className}>
    <p className={open ? '' : 'wf-clamp'} style={{ '--lines': lines } as CSSProperties}>{text}</p>
    {long && <button className="wf-more" onClick={() => setOpen(!open)}>{open ? 'Less' : 'More'}</button>}
  </div>
}

/** A bot's whole last reply in a task, as plain text (no cards or code). */
function fullReply(node?: FlowNode): string | undefined {
  const reply = node && [...node.events].reverse().find((e) => e.kind === 'reply' && e.state === 'done')
  return reply ? gist(reply.text, 2400) || undefined : undefined
}

function TaskPage({ task, roster, select }: { task: FlowTask; roster: BotMap; select: Select }) {
  const name = nameIn(roster)
  const story = taskStory(task)
  const by = story.by ? task.nodes.find((n) => n.profile === story.by) : undefined
  const result = (!isActive(task.state) && fullReply(by)) || story.result
  const byBot = story.by ? roster.get(story.by) : undefined
  return <article className="wf-page" style={taskColor(task)}>
    <TaskTop task={task} big />
    {task.asked && <div className="wf-asked">
      <small>{task.origin === 'you' ? 'You asked' : `${name(task.origin)} asked`}</small>
      <Folded text={withoutCanvas(task.asked)} lines={3} />
    </div>}
    {(result || story.chart) && <section className="wf-result">
      <div className="wf-result-text">
        <span className="wf-result-head">{byBot && <Avatar bot={byBot} size={20} />}{isActive(task.state) ? 'So far' : 'Result'}{story.by ? ` · ${name(story.by)}` : ''}</span>
        {result && <Folded text={result} lines={5} />}
      </div>
      {story.chart && <div className="wf-result-chart"><CanvasChart chart={story.chart} color={task.color} /></div>}
    </section>}
    <h3 className="wf-label">How it went</h3>
    <FlowGraph task={task} roster={roster} select={select} />
  </article>
}

function headline(event: FlowEvent, name: (p: string) => string): string {
  switch (event.kind) {
    case 'asked': return 'You asked'
    case 'received': return `From ${event.bot ? name(event.bot) : 'a teammate'}`
    case 'sent': return `To ${event.bot ? name(event.bot) : 'a teammate'}`
    case 'answer': return `${event.bot ? name(event.bot) : 'Teammate'} answered`
    case 'reply': return 'Replied'
    case 'note': return 'Update'
    case 'approval': return 'Asked for your OK'
    case 'error': return 'Problem'
    default: return event.text
  }
}

/** One line of a bot's activity: steps on one line with their icon, messages with their start. Opens for all. */
function EventRow({ event, color, name }: { event: FlowEvent; color: string; name: (p: string) => string }) {
  const step = event.kind === 'step'
  const body = step ? undefined : withoutCanvas(event.text)
  const Icon = step ? ACTION_ICONS[actionKind(event)] : EVENT_ICONS[event.kind]
  const tint = event.state === 'error' ? 'var(--danger)' : event.state === 'running' ? color : 'var(--text-3)'
  const more = !!(body && body.length > 140) || !!event.input || !!event.output
  const head = <>
    <span className="wf-event-icon" style={{ color: tint }}><Icon size={13} aria-hidden /></span>
    <span className="wf-event-main">
      <span className="wf-event-title">{step ? event.text : headline(event, name)}</span>
      {body && <span className="wf-event-body">{gist(body, 200)}</span>}
    </span>
    {event.state === 'running' ? <i className="wf-live" style={{ background: color }} /> : <small>{when(event.ts)}</small>}
  </>
  if (!more) return <div className="wf-event">{head}</div>
  return <details className="wf-event">
    <summary>{head}</summary>
    {body && body.length > 140 && <p className="wf-event-full">{body}</p>}
    {event.input && <pre><b>In</b> {event.input}</pre>}
    {event.output && <pre><b>Out</b> {event.output}</pre>}
  </details>
}

const EVENTS_FIRST = 12

/** A bot's whole activity in one task, folded until you open it. */
function Activity({ node, color, name }: { node: FlowNode; color: string; name: (p: string) => string }) {
  const [all, setAll] = useState(false)
  if (!node.events.length) return null
  const events = all ? node.events : node.events.slice(-EVENTS_FIRST)
  return <details className="wf-activity">
    <summary>Activity · {node.events.length}<ChevronDown size={14} aria-hidden /></summary>
    {node.events.length > EVENTS_FIRST && <button className="wf-more" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show ${node.events.length - EVENTS_FIRST} earlier`}</button>}
    {events.map((event) => <EventRow key={event.id} event={event} color={color} name={name} />)}
  </details>
}

/** One bot's part in a task, in full: what it did, what came out, its chart and its activity. */
function PartPanel({ task, node, name }: { task: FlowTask; node: FlowNode; name: (p: string) => string }) {
  const story = nodeStory(node)
  const parent = node.parent ? task.nodes.find((n) => n.key === node.parent) : undefined
  const role = parent ? `Asked by ${name(parent.profile)}` : task.origin === 'you' ? 'Lead' : `Lead · for ${name(task.origin)}`
  const line = nodeLine(node)
  const text = (!isActive(node.state) && fullReply(node)) || line.text
  return <section className={`wf-part wf-tone-${line.tone}`} style={{ ...taskColor(task), '--tint': stateTint(node.state, task.color) } as CSSProperties}>
    <span className="wf-part-head">
      <small>{[role, duration(node.startedAt, node.endedAt)].filter(Boolean).join(' · ')}</small>
      <StatePill state={node.state} color={task.color} />
    </span>
    {text && <Folded className="wf-part-text" text={text} lines={4} />}
    {!text && node.state === 'waiting' && <p className="wf-quiet"><Clock size={13} aria-hidden /> {node.now}</p>}
    <Chips node={node} max={6} />
    {story.chart && <CanvasChart chart={story.chart} color={task.color} />}
    <Activity node={node} color={task.color} name={name} />
  </section>
}

function BotPage({ profile, bot, tasks, roster, focus, select }: { profile: string; bot?: Bot; tasks: FlowTask[]; roster: BotMap; focus?: string; select: Select }) {
  const name = nameIn(roster)
  const mine = tasksOfBot(tasks, profile)
  const running = mine.filter((t) => isActive(t.state))
  const ordered = focus ? [...mine.filter((t) => t.id === focus), ...mine.filter((t) => t.id !== focus)] : mine
  return <article className="wf-page">
    <header className="wf-hero">
      {bot && <Avatar bot={bot} size={72} />}
      <span>
        <h2>{bot?.name ?? profile}</h2>
        <small>{running.length ? `Working on ${running.length} task${running.length === 1 ? '' : 's'}` : mine.length ? 'Nothing running' : 'No tasks in the last two days'}</small>
      </span>
    </header>
    {ordered.map((task) => <section key={task.id} className="wf-bot-task">
      <TaskTop task={task} onOpen={() => select({ task: task.id })} />
      {task.nodes.filter((n) => n.profile === profile).map((node) => <PartPanel key={node.key} task={task} node={node} name={name} />)}
    </section>)}
  </article>
}

/** Finished tasks as tiles: the task, what came out (or its chart), who worked on it, when. */
function DoneTiles({ tasks, roster, select }: { tasks: FlowTask[]; roster: BotMap; select: Select }) {
  const [shown, setShown] = useState(TILES_FIRST)
  return <>
    <div className="wf-tiles">
      {tasks.slice(0, shown).map((task) => {
        const { result, chart } = taskStory(task)
        const bad = task.state === 'failed' || task.state === 'stopped'
        const people = [...new Set(task.nodes.map((n) => n.profile))].map((p) => roster.get(p)).filter((b) => !!b)
        return <button key={task.id} className="wf-tile" style={taskColor(task)} onClick={() => select({ task: task.id })}>
          <span className="wf-tile-top"><StatePill state={task.state} color={task.color} /><small>{duration(task.startedAt, task.endedAt)}</small></span>
          <strong>{task.title}</strong>
          {chart ? <CanvasChart compact chart={chart} color={task.color} />
            : <span className={bad && !result ? 'wf-tile-result bad' : 'wf-tile-result'}>{result ?? (bad ? STATE_LABEL[task.state] : `${task.steps} step${task.steps === 1 ? '' : 's'}`)}</span>}
          <span className="wf-tile-foot">
            <span className="wf-people" aria-label={people.map((b) => b.name).join(', ')}>
              {people.slice(0, 5).map((b) => <Avatar key={b.profile} bot={b} size={22} />)}
              {people.length > 5 && <small>+{people.length - 5}</small>}
            </span>
            <small>{when(task.endedAt ?? task.startedAt)}</small>
          </span>
        </button>
      })}
    </div>
    {tasks.length > TILES_FIRST && <div className="wf-pagination">
      {shown < tasks.length && <button className="pill-btn" onClick={() => setShown(shown + TILES_STEP)}>Show more</button>}
      {shown > TILES_FIRST && <button className="pill-btn" onClick={() => setShown(TILES_FIRST)}>Show less</button>}
    </div>}
  </>
}

function Chip({ onClick, children, color }: { onClick: () => void; children: ReactNode; color?: string }) {
  return <button className="wf-chip" style={color ? ({ '--task-color': color } as CSSProperties) : undefined} onClick={onClick}>{children}</button>
}

export default function WorkflowCanvas() {
  const tasks = useCanvasTasks()
  const bots = useGroove((s) => s.bots)
  const roster = useMemo(() => new Map(bots.map((b) => [b.profile, b])), [bots])
  const [trail, setTrail] = useState<Focus[]>([])
  const scroll = useRef<HTMLDivElement>(null)
  const doneRef = useRef<HTMLElement>(null)
  const selected = trail.at(-1)
  const task = selected && 'task' in selected ? tasks.find((t) => t.id === selected.task) : undefined
  const profile = selected && 'profile' in selected ? selected.profile : undefined
  const bot = profile ? roster.get(profile) : undefined
  const running = tasks.filter((t) => isActive(t.state)).sort((a, b) => a.startedAt - b.startedAt)
  const finished = tasks.filter((t) => !isActive(t.state)).sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt))
  const select: Select = (next) => setTrail((old) => [...old, next])
  const back = () => selected ? setTrail((old) => old.slice(0, -1)) : useGroove.getState().set({ page: 'chat' })
  usePhoneBackDismiss(!!selected, back)
  useEffect(() => { scroll.current?.scrollTo(0, 0) }, [selected])
  const smooth = reduced() ? 'auto' : 'smooth'
  const goTo = (id: string) => document.getElementById(`wf-task-${id}`)?.scrollIntoView({ behavior: smooth, block: 'start' })
  let view: ReactNode
  if (profile) view = <BotPage profile={profile} bot={bot} tasks={tasks} roster={roster} focus={'project' in selected! ? selected.project : undefined} select={select} />
  else if (task) view = <TaskPage task={task} roster={roster} select={select} />
  else if (selected) view = <p className="empty-note">This task is no longer on the Canvas.</p>
  else view = <>
    <Desk tasks={tasks} roster={roster} select={select} />
    {!!finished.length && <section className="wf-finished" ref={doneRef}><h2>Done</h2><DoneTiles tasks={finished} roster={roster} select={select} /></section>}
  </>
  return <main className="wf-canvas">
    <header className="wf-heading">
      <button className="icon-btn" onClick={back} aria-label={selected ? 'Back to previous Canvas view' : 'Close Canvas'}><ArrowLeft size={18} /></button>
      <h1>{profile ? bot?.name ?? profile : task ? 'Task' : 'Canvas'}</h1>
      {!selected && (running.length > 0 || finished.length > 0) && <nav className="wf-chips-bar" aria-label="Tasks">
        {running.slice(0, 4).map((t) => <Chip key={t.id} color={t.color} onClick={() => goTo(t.id)}><i />{t.title}</Chip>)}
        {running.length > 4 && <span className="wf-chip">+{running.length - 4}</span>}
        {finished.length > 0 && <Chip onClick={() => doneRef.current?.scrollIntoView({ behavior: smooth, block: 'start' })}><Check size={13} aria-hidden />{finished.length} done</Chip>}
      </nav>}
      {bot && <button className="wf-open-chat" onClick={() => void useGroove.getState().openBot(bot.profile)}>Chat <ArrowUpRight size={15} /></button>}
    </header>
    <div className="wf-scroll scroll" ref={scroll}>
      <div className="wf-view" key={trail.length + ':' + JSON.stringify(selected ?? '')}>{view}</div>
    </div>
  </main>
}
