import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ArrowLeft, ArrowUpRight, ArrowUpRight as SendIcon, Brain, ChevronRight, ClipboardList, Code, Eye, File, Globe, Hand, Monitor, Search, Shapes, Wrench } from 'lucide-react'
import type { Bot } from '../types'
import { layoutCanvas, type Placed } from '../lib/canvasLayout'
import { nodeStory, taskNow, taskStory, withoutCanvas, type ActionKind } from '../lib/canvasStory'
import { buildTasks, duration, eventLine, isActive, STATE_LABEL, tasksOfBot, type FlowNode, type FlowTask } from '../lib/workflow'
import { useGroove } from '../lib/store'
import { usePhoneBackDismiss } from '../lib/phoneBack'
import { Avatar } from './Avatar'
import { CanvasChart } from './CanvasChart'
import '../styles/canvas.css'

type Focus = { task: string } | { profile: string; project?: string }
type BotMap = Map<string, Bot>
type Select = (focus: Focus) => void

const ACTION_ICONS = {
  search: Search, web: Globe, file: File, code: Code, memory: Brain, look: Eye,
  plan: ClipboardList, computer: Monitor, app: Shapes, other: Wrench, message: SendIcon, 'needs-you': Hand,
} satisfies Record<ActionKind | 'message' | 'needs-you', typeof Search>

const taskColor = (task: FlowTask) => ({ '--task-color': task.color }) as CSSProperties
const botName = (roster: BotMap, profile: string) => roster.get(profile)?.name ?? profile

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

function PartCard({ task, node, roster, select }: { task: FlowTask; node: FlowNode; roster: BotMap; select?: Select }) {
  const name = (profile: string) => botName(roster, profile)
  const bot = roster.get(node.profile)
  const parent = task.nodes.find((n) => n.key === node.parent)
  const story = nodeStory(node)
  const header = <>
    {bot && <Avatar bot={bot} size={34} />}
    <span><strong>{name(node.profile)}</strong><small>{parent ? 'Asked by ' + name(parent.profile) : 'Lead'} · {STATE_LABEL[node.state]}</small></span>
  </>
  return <section className="wf-part" style={taskColor(task)}>
    {select ? <button className="wf-part-head" onClick={() => select({ profile: node.profile, project: task.id })}>
      {header}<ChevronRight size={16} />
    </button> : <div className="wf-part-head">{header}</div>}
    {story.doing && <p>{story.doing}</p>}
    {story.result && story.result !== story.doing && <p>{story.result}</p>}
    {!!story.actions.length && <div className="wf-actions">{story.actions.map((action) => {
      const Icon = ACTION_ICONS[action.kind]
      return <small key={action.kind}><Icon size={13} aria-hidden="true" />{action.label}</small>
    })}</div>}
    {!select && story.chart && <CanvasChart chart={story.chart} color={task.color} />}
    {!select && !!node.events.length && <details className="wf-activity">
      <summary>Activity · {node.events.length}</summary>
      {[...node.events].reverse().map((event) => {
        const line = eventLine({ ...event, text: withoutCanvas(event.text) }, name)
        return event.input || event.output ? <details key={event.id}>
          <summary>{line}</summary>
          {event.input && <pre>{event.input}</pre>}
          {event.output && <pre>{event.output}</pre>}
        </details> : <p key={event.id}>{line}</p>
      })}
    </details>}
  </section>
}

function TaskDetail({ task, roster, select }: { task: FlowTask; roster: BotMap; select: Select }) {
  const { result, chart, by } = taskStory(task)
  return <article className="wf-task-detail" style={taskColor(task)}>
    <header>
      <small>{STATE_LABEL[task.state]} · {duration(task.startedAt, task.endedAt)}</small>
      <h2>{task.title}</h2>
      {task.asked && <details className="wf-request">
        <summary>{task.origin === 'you' ? 'You asked' : botName(roster, task.origin) + ' asked'}</summary>
        <p>{withoutCanvas(task.asked)}</p>
      </details>}
    </header>
    {(result || chart) && <section className="wf-result">
      <h3>{isActive(task.state) ? 'So far' : 'Result'}</h3>
      {by && <small>{botName(roster, by)}</small>}
      {result && <p>{result}</p>}
      {chart && <CanvasChart chart={chart} color={task.color} />}
    </section>}
    <h3>Team activity</h3>
    <div className="wf-parts">{task.nodes.map((node) => <PartCard key={node.key} task={task} node={node} roster={roster} select={select} />)}</div>
  </article>
}

function TaskTiles({ tasks, roster, select }: { tasks: FlowTask[]; roster: BotMap; select: Select }) {
  const [shown, setShown] = useState(8)
  return <div className="wf-tiles">
    {tasks.slice(0, shown).map((task) => {
      const { result, chart } = taskStory(task)
      const people = [...new Set(task.nodes.map((n) => n.profile))].map((profile) => roster.get(profile)).filter((bot) => !!bot)
      return <button key={task.id} className="wf-tile" style={taskColor(task)} onClick={() => select({ task: task.id })}>
        <small><i className="wf-status-dot" />{STATE_LABEL[task.state]} · {duration(task.startedAt, task.endedAt)}</small>
        <strong>{task.title}</strong>
        {chart && <CanvasChart compact chart={chart} color={task.color} />}
        {result && <span className="wf-tile-result">{result}</span>}
        {!!people.length && <span className="wf-people" aria-label={people.map((bot) => bot.name).join(', ')}>
          {people.slice(0, 4).map((bot) => <Avatar key={bot.profile} bot={bot} size={23} />)}
          {people.length > 4 && <small>+{people.length - 4}</small>}
        </span>}
      </button>
    })}
    {tasks.length > 8 && <div className="wf-pagination">
      {shown < tasks.length && <button className="pill-btn" onClick={() => setShown(shown + 16)}>Show more</button>}
      {shown > 8 && <button className="pill-btn" onClick={() => setShown(8)}>Show less</button>}
    </div>}
  </div>
}

function Face({ spot, bot, task, select }: { spot: Placed; bot?: Bot; task?: FlowTask; select: Select }) {
  const name = bot?.name ?? spot.profile
  const labelWidth = spot.labelW ?? spot.size + 20
  const node = task?.nodes.find((n) => n.profile === spot.profile && (spot.home || spot.key === task.id + '|' + n.key))
  const size = spot.size
  const style = { left: spot.x, top: spot.y, width: size, height: size, '--task-color': task?.color ?? 'var(--line-strong)',
    '--float-ms': spot.drift?.ms + 'ms', '--float-y': (spot.drift?.dy ?? 0) + 'px', animationDelay: -(spot.drift?.phase ?? 0) + 's' } as CSSProperties
  return <button className={'wf-face wf-' + spot.mode} style={style} title={name} aria-label={'View ' + name + ' on Canvas'}
    onClick={() => select({ profile: spot.profile })}>
    {bot ? <Avatar bot={bot} size={Math.floor(size * 0.8)} /> : name.slice(0, 1)}
    {spot.mode !== 'dock' && <span className="wf-tag" style={{ width: labelWidth }}>
      <strong>{name}</strong>{node && <small>{STATE_LABEL[node.state]}</small>}
    </span>}
  </button>
}

function Field({ tasks, roster, select }: { tasks: FlowTask[]; roster: BotMap; select: Select }) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const obs = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)))
    if (ref.current) obs.observe(ref.current)
    return () => obs.disconnect()
  }, [])
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])
  const stories = useMemo(() => new Map(tasks.filter((t) => isActive(t.state)).map((t) => [t.id, taskStory(t)])), [tasks])
  const layout = useMemo(() => {
    if (!width) return null
    const visible = [...roster.values()].filter((b) => !b.hidden).map((b) => b.profile)
    return layoutCanvas({ bots: visible, tasks, width, height: Math.min(520, Math.max(260, visible.length * 45)), landscape: width >= 720, footer: (t) => stories.get(t.id)?.chart ? 100 : 76 })
  }, [width, tasks, roster, stories])
  return <div className="wf-field" ref={ref} style={{ height: layout?.height ?? 280 }}>
    {layout && <>
      <svg width="100%" height="100%" className="wf-wires" aria-hidden>
        {layout.wires.map((w) => <g key={w.key} stroke={w.color} strokeLinecap="round" fill="none">
          <path d={w.d} strokeWidth={2} opacity={0.55} />
          {w.state === 'active' && <path className={'wf-pulse' + (w.flow === 'up' ? ' up' : '')} d={w.d} pathLength="100" strokeWidth={3} strokeDasharray="12 100" />}
        </g>)}
      </svg>
      {layout.blocks.map((block) => {
        const task = byId.get(block.task)!
        const now = taskNow(task)
        const chart = stories.get(task.id)?.chart
        // The now card stays readable on a wide screen: centred under its tree, never wider than a card.
        const nowW = Math.min(block.width, 620)
        return <div key={task.id}>
          <button className="wf-project" style={{ left: block.x, top: block.y, width: block.width }} onClick={() => select({ task: task.id })}>
            <i style={{ background: task.color }} /><strong>{task.title}</strong><ChevronRight size={16} />
          </button>
          <button className="wf-now" style={{ left: block.x + (block.width - nowW) / 2, top: block.feedY, width: nowW, height: block.feedH - 10, borderLeftColor: task.color }} onClick={() => select({ task: task.id })}>
            <span className="wf-now-text">
              <small>{now ? roster.get(now.node.profile)?.name ?? now.node.profile : STATE_LABEL[task.state]}</small>
              <span>{now?.text || task.progress?.label || STATE_LABEL[task.state]}</span>
            </span>
            {chart && <CanvasChart compact chart={chart} color={task.color} />}
          </button>
        </div>
      })}
      {layout.nodes.map((spot) => <Face key={spot.key} spot={spot} bot={roster.get(spot.profile)} task={spot.task ? byId.get(spot.task) : undefined} select={select} />)}
      {!layout.nodes.length && <p className="empty-note">Your bots will appear here.</p>}
    </>}
  </div>
}

export default function WorkflowCanvas() {
  const tasks = useCanvasTasks()
  const bots = useGroove((s) => s.bots)
  const roster = useMemo(() => new Map(bots.map((b) => [b.profile, b])), [bots])
  const [trail, setTrail] = useState<Focus[]>([])
  const scroll = useRef<HTMLDivElement>(null)
  const selected = trail.at(-1)
  const task = selected && 'task' in selected ? tasks.find((t) => t.id === selected.task) : undefined
  const profile = selected && 'profile' in selected ? selected.profile : undefined
  const bot = profile ? roster.get(profile) : undefined
  const mine = profile ? tasksOfBot(tasks, profile) : []
  const finished = tasks.filter((t) => !isActive(t.state))
  const select: Select = (next) => setTrail((old) => [...old, next])
  const back = () => selected ? setTrail((old) => old.slice(0, -1)) : useGroove.getState().set({ page: 'chat' })
  usePhoneBackDismiss(!!selected, back)
  useEffect(() => { scroll.current?.scrollTo(0, 0) }, [selected])
  return <main className="wf-canvas">
    <header className="wf-heading">
      <button className="icon-btn" onClick={back} aria-label={selected ? 'Back to previous Canvas view' : 'Close Canvas'}><ArrowLeft size={18} /></button>
      <h1>{profile ? bot?.name ?? profile : task ? 'Task' : 'Canvas'}</h1>
      {bot && <button className="wf-chat" onClick={() => void useGroove.getState().openBot(bot.profile)}>Chat <ArrowUpRight size={15} /></button>}
    </header>
    <div className="wf-scroll scroll" ref={scroll}>
      {profile ? <section className="wf-profile">
        {bot && <Avatar bot={bot} size={70} />}
        {mine.length ? <TaskTiles tasks={mine} roster={roster} select={select} /> : <p>No projects in the last two days.</p>}
      </section> : task ? <TaskDetail task={task} roster={roster} select={select} /> : selected ? <p className="empty-note">This task is no longer on the Canvas.</p> : <>
        <Field tasks={tasks} roster={roster} select={select} />
        {!!finished.length && <section className="wf-finished"><h2>Recent projects</h2><TaskTiles tasks={finished} roster={roster} select={select} /></section>}
      </>}
    </div>
  </main>
}
