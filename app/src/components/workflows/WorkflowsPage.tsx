/** The Workflows page (9 Dec 2026, KHA-66; redesigned the same day after Owner's screenshots): the workflows list on
 *  the left (running ones glow), the board for the open workflow with its name and the bot that handles it, and the
 *  board's own buttons (On/Paused, history, delete, Run) floating under the window's title bar. Runs live on the hub,
 *  so they keep going while you are on another page; the open workflow and the list's state are kept. Saved as you
 *  edit; undo with Ctrl+Z. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, History, PanelLeftOpen, Pause, Play, Plus, Square, Trash2 } from 'lucide-react'
import { hub, type HubMessage } from '../../lib/hub'
import { useGroove } from '../../lib/store'
import { homeBot } from '../../lib/home'
import { blank, kindInfo, type WfRun, type Workflow } from '../../lib/workflows'
import type { Bot } from '../../types'
import { Avatar } from '../Avatar'
import { botTint } from '../../lib/avatarShapes'
import { HistoryPanel } from './HistoryPanel'
import { WorkflowBoard } from './WorkflowBoard'
import { WorkflowList, workflowLine } from './WorkflowList'
import { WORKFLOW_OPEN_EVENT, WORKFLOW_OPEN_KEY } from '../../lib/workflowNav'
import '../../styles/workflows.css'
import '../../styles/workflowSteps.css'

const SAVE_MS = 600
const UNDO_KEEP = 60
const OPEN_KEY = WORKFLOW_OPEN_KEY
const LIST_KEY = 'ghost.workflows.list'
const kept = (key: string) => { try { return localStorage.getItem(key) ?? undefined } catch { return undefined } }
const keep = (key: string, value?: string) => { try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key) } catch { /* private mode */ } }

function Preview({ workflow }: { workflow: Workflow }) {
  const steps = workflow.nodes.filter((n) => n.kind !== 'note').slice(0, 5)
  return (
    <div className="wfp-preview" aria-hidden="true">
      {steps.map((n, i) => <span key={n.id} className={`wfp-chip kind-${n.kind}`} style={{ marginTop: i % 2 ? 18 : 0 }}>{kindInfo(n.kind).label}</span>)}
    </div>
  )
}

function StartPage({ workflows, runs, live, onOpen, onNew }: {
  workflows: Workflow[]; runs: Record<string, WfRun[]>; live: Record<string, WfRun>; onOpen: (id: string) => void; onNew: () => void
}) {
  return (
    <div className="wfp-start scroll">
      <div className="wfp-start-head">
        <h2>Your workflows</h2>
        <button className="pill-btn primary" onClick={onNew}><Plus size={14} /> New workflow</button>
      </div>
      {workflows.length > 0 ? (
        <div className="wfp-grid">
          {workflows.map((w) => (
            <button key={w.id} className={`wfp-tile${live[w.id] ? ' running' : ''}`} onClick={() => onOpen(w.id)}>
              <Preview workflow={w} />
              <b>{w.name}</b>
              <small>{workflowLine(w, live[w.id], runs[w.id]?.[0])}</small>
            </button>
          ))}
        </div>
      ) : <p className="wfp-note wfp-start-empty">No workflows yet. Make one here, or ask a bot in its chat.</p>}
    </div>
  )
}

/** The responsible bot: it owns this workflow, gets the result of every run in its chat and answers for it.
 *  "Whoever starts it" (lead '') hands that to the bot that starts a run. */
function LeadPicker({ bots, lead, onPick }: { bots: Bot[]; lead?: string; onPick: (profile: string) => void }) {
  const [open, setOpen] = useState(false)
  const bot = bots.find((b) => b.profile === lead)
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [open])
  return (
    <div className="wfp-lead no-drag">
      <button className="wfp-lead-btn" onClick={() => setOpen(!open)} aria-expanded={open} data-tip="The bot that runs this workflow and reports on it">
        <span className="wfp-lead-label">Responsible</span>
        {bot ? <><Avatar bot={bot} size={18} rest /> <b>{bot.name}</b></> : <b>Whoever starts it</b>}
        <ChevronDown size={13} />
      </button>
      {open && <>
        <div className="menu-scrim" onClick={() => setOpen(false)} />
        <div className="menu wfp-lead-menu" role="menu">
          <button className={`menu-item${!lead ? ' on' : ''}`} role="menuitemradio" aria-checked={!lead} onClick={() => { onPick(''); setOpen(false) }}>
            <span className="wfp-lead-any" aria-hidden="true" /> <span>Whoever starts it</span>{!lead && <Check size={14} className="wfp-lead-check" />}
          </button>
          {bots.map((b) => (
            <button key={b.profile} className={`menu-item${b.profile === lead ? ' on' : ''}`} role="menuitemradio" aria-checked={b.profile === lead}
              onClick={() => { onPick(b.profile); setOpen(false) }}>
              <Avatar bot={b} size={18} rest /> <span>{b.name}</span>{b.profile === lead && <Check size={14} className="wfp-lead-check" />}
            </button>
          ))}
        </div>
      </>}
    </div>
  )
}

type WorkflowsReply = { workflows: Workflow[]; runs: Record<string, WfRun[]>; live: WfRun[] }
/** The last list the hub sent, so a first visit draws it at once instead of "No workflows yet" and a pop-in (the
 *  app fetches it in the background once it has settled, App.tsx). */
let lastReply: WorkflowsReply | null = null
const fetchWorkflows = () => hub.rest<WorkflowsReply>('/api/workflows').then((d) => { lastReply = d; return d })
export function prefetchWorkflows(): void { if (!lastReply) void fetchWorkflows().catch(() => {}) }

export default function WorkflowsPage() {
  const bots = useGroove((s) => s.bots)
  const say = useGroove((s) => s.say)
  const [workflows, setWorkflows] = useState<Workflow[]>(() => lastReply?.workflows ?? [])
  const [runs, setRuns] = useState<Record<string, WfRun[]>>(() => lastReply?.runs ?? {})
  const [live, setLive] = useState<Record<string, WfRun>>(() => Object.fromEntries((lastReply?.live ?? []).map((r) => [r.workflow, r])))
  const [openId, setOpenIdRaw] = useState<string | undefined>(() => kept(OPEN_KEY))
  const setOpenId = useCallback((id?: string) => { setOpenIdRaw(id); keep(OPEN_KEY, id) }, [])
  useEffect(() => {
    const open = (e: Event) => setOpenIdRaw((e as CustomEvent<string>).detail)
    window.addEventListener(WORKFLOW_OPEN_EVENT, open)
    return () => window.removeEventListener(WORKFLOW_OPEN_EVENT, open)
  }, [])
  const [listShown, setListShown] = useState(() => kept(LIST_KEY) !== 'hidden')
  const showList = (on: boolean) => { setListShown(on); keep(LIST_KEY, on ? undefined : 'hidden') }
  const [loaded, setLoaded] = useState(() => lastReply !== null)
  const [error, setError] = useState<string>()
  const timers = useRef(new Map<string, number>())
  const undo = useRef<Workflow[]>([])
  const redo = useRef<Workflow[]>([])
  const lastPush = useRef(0)

  useEffect(() => {
    const load = () => fetchWorkflows()
      .then((d) => {
        // A workflow a bot saved comes in; one Owner is editing here keeps its unsaved changes.
        setWorkflows((mine) => d.workflows.map((w) => (timers.current.has(w.id) ? mine.find((m) => m.id === w.id) ?? w : w)))
        setRuns(d.runs)
        setLive(Object.fromEntries(d.live.map((r) => [r.workflow, r])))
        setLoaded(true)
      })
      .catch((e: Error) => setError(`Workflows are unavailable: ${e.message}`))
    void load()
    return hub.on((msg: HubMessage) => {
      if (msg.type === 'workflows.changed') { void load(); return }
      if (msg.type !== 'workflow.run') return
      const run = msg.run as WfRun
      if (run.state === 'running') setLive((l) => ({ ...l, [run.workflow]: run }))
      else {
        setLive((l) => { const { [run.workflow]: _gone, ...rest } = l; return rest })
        setRuns((r) => ({ ...r, [run.workflow]: [run, ...(r[run.workflow] ?? []).filter((x) => x.id !== run.id)].slice(0, 30) }))
      }
    })
  }, [])

  const persist = useCallback((wf: Workflow) => {
    window.clearTimeout(timers.current.get(wf.id))
    timers.current.set(wf.id, window.setTimeout(() => {
      hub.rest('/api/workflows/save', { workflow: wf }).catch((e: Error) => say(`Not saved: ${e.message}`))
        .finally(() => timers.current.delete(wf.id))
    }, SAVE_MS))
  }, [say])

  const current = workflows.find((w) => w.id === openId)

  const update = useCallback((next: Workflow, record = true) => {
    setWorkflows((list) => {
      const before = list.find((w) => w.id === next.id)
      if (record && before && Date.now() - lastPush.current > 400) {
        undo.current = [...undo.current, before].slice(-UNDO_KEEP)
        redo.current = []
        lastPush.current = Date.now()
      }
      return before ? list.map((w) => (w.id === next.id ? next : w)) : [...list, next]
    })
    persist(next)
  }, [persist])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || !current) return
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea')) return
      const from = e.shiftKey ? redo : undo
      const to = e.shiftKey ? undo : redo
      const prev = from.current.filter((w) => w.id === current.id).pop()
      if (!prev) return
      e.preventDefault()
      from.current = from.current.filter((w) => w !== prev)
      to.current = [...to.current, current]
      update(prev, false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [current, update])

  const create = (made: Workflow) => {
    // A new workflow is handled by the bot that opens first (Settings > Opens first), not always the default bot.
    const wf = made.lead ? made : { ...made, lead: homeBot(bots)?.profile }
    const unique = workflows.some((w) => w.name === wf.name) ? { ...wf, name: `${wf.name} ${workflows.length + 1}` } : wf
    update(unique, false)
    setOpenId(unique.id)
  }
  const removeById = async (id: string) => {
    const r = await hub.rest<{ ok?: boolean; error?: string }>('/api/workflows/delete', { id }).catch((e: Error) => ({ ok: false, error: e.message }))
    if (r.error) { say(`Not deleted: ${r.error}`); return }
    setWorkflows((list) => list.filter((w) => w.id !== id))
    if (openId === id) setOpenId(undefined)
  }
  const [asking, setAsking] = useState(false)
  useEffect(() => setAsking(false), [openId])
  /** The whole workflow, one step (`node`), or one step and every step after it (`from`, KHA-84). */
  const runNow = async (node?: string, from?: string) => {
    if (!current) return
    window.clearTimeout(timers.current.get(current.id))
    try {
      await hub.rest('/api/workflows/save', { workflow: current })
      await hub.rest('/api/workflows/run', { id: current.id, node, ...(from ? { from } : {}) })
    } catch (e) { say(`Not started: ${(e as Error).message}`) }
  }
  const [historyOpen, setHistoryOpen] = useState(false)
  const [shownRun, setShownRun] = useState<string>()
  useEffect(() => setShownRun(undefined), [openId])
  const picked = shownRun ? runs[current?.id ?? '']?.find((r) => r.id === shownRun) : undefined
  const run = current ? live[current.id] ?? picked ?? runs[current.id]?.[0] : undefined
  const botName = (p: string) => bots.find((b) => b.profile === p)?.name ?? p
  const restore = (version: Workflow) => {
    if (!current) return
    const back = { ...current, name: version.name, nodes: version.nodes, edges: version.edges, lead: version.lead }
    update(back)
    window.clearTimeout(timers.current.get(current.id))
    timers.current.delete(current.id)
    hub.rest('/api/workflows/save', { workflow: back, by: 'restore' }).catch((e: Error) => say(`Not restored: ${e.message}`))
  }
  const running = !!(current && live[current.id])
  const shownBots = useMemo(() => bots.filter((b) => !b.hidden), [bots])
  const botList = useMemo(() => shownBots.map((b) => ({ profile: b.profile, name: b.name, avatar: b.avatar, color: b.color, shape: b.shape, model: b.model })), [shownBots])
  const leadBot = current ? bots.find((b) => b.profile === current.lead) : undefined
  // A workflow kept open that was deleted elsewhere: back to the start page once the list is in.
  useEffect(() => { if (loaded && openId && !workflows.some((w) => w.id === openId)) setOpenId(undefined) }, [loaded, openId, workflows, setOpenId])

  return (
    <div className={`wfp-page${listShown ? ' with-list' : ''}`}>
      {listShown && <WorkflowList workflows={workflows} live={live} runs={runs} bots={bots} current={current?.id}
        onOpen={setOpenId} onNew={() => create(blank())} onDelete={(id) => void removeById(id)} onHide={() => showList(false)} />}
      <div className="wfp-pane">
        <header className="wfp-top drag" data-tauri-drag-region>
          {!listShown && <button className="icon-btn no-drag" onClick={() => showList(true)} aria-label="Show the workflows list" data-tip="Workflows">
            <PanelLeftOpen size={16} /></button>}
          {current ? <>
            <input className="wfp-name no-drag" value={current.name} aria-label="Workflow name" maxLength={80}
              onChange={(e) => update({ ...current, name: e.target.value })} />
            <LeadPicker bots={shownBots} lead={current.lead} onPick={(lead) => update({ ...current, lead })} />
          </> : <span className="wfp-title">Workflows</span>}
        </header>
        {error && <div className="empty-note">{error}</div>}
        {current ? (
          <div className="wfp-main">
            <WorkflowBoard workflow={current} run={run} running={running} bots={botList} accent={(leadBot && botTint(leadBot)) || undefined}
              onChange={update} onRunStep={(node) => void runNow(node)} onRunFrom={(node) => void runNow(undefined, node)}
              onAnswer={(node, approve) => run && void hub.rest('/api/workflows/answer', { run: run.id, node, approve })} />
            <div className="wfp-actions">
              <button className={`pill-btn wfp-state${current.active ? ' on' : ''}`} onClick={() => update({ ...current, active: !current.active })}
                data-tip={current.active ? 'Scheduled runs are on. Click to pause.' : 'Paused: only runs by hand. Click to turn on.'}>
                {current.active ? <><Play size={13} /> On</> : <><Pause size={13} /> Paused</>}
              </button>
              <button className={`icon-btn${historyOpen ? ' on' : ''}`} onClick={() => setHistoryOpen(!historyOpen)} aria-label="History" data-tip="Outputs and versions">
                <History size={15} /></button>
              {asking
                ? <span className="wfp-confirm"><button className="wfp-row-del" onClick={() => { setAsking(false); void removeById(current.id) }}>Delete</button>
                    <button className="wfp-row-keep" onClick={() => setAsking(false)}>Keep</button></span>
                : <button className="icon-btn" onClick={() => setAsking(true)} aria-label="Delete workflow" data-tip="Delete workflow"><Trash2 size={15} /></button>}
              {!running && run?.state === 'interrupted' && <button className="pill-btn" onClick={() => void hub.rest('/api/workflows/resume', { run: run.id }).catch((e: Error) => say(`Not resumed: ${e.message}`))}
                data-tip="The hub restarted during this run. Carry on from the steps already done."><Play size={13} /> Resume</button>}
              {running && run
                ? <button className="pill-btn wfp-stop" onClick={() => hub.rest('/api/workflows/stop', { run: run.id })}><Square size={13} /> Stop</button>
                : <button className="pill-btn primary" onClick={() => void runNow()}><Play size={13} /> Run workflow</button>}
            </div>
            {historyOpen && <HistoryPanel workflow={current} runs={runs[current.id] ?? []} shownRun={run?.id} botName={botName}
              onShowRun={setShownRun} onRestore={restore} onClose={() => setHistoryOpen(false)} />}
          </div>
        ) : !error && <StartPage workflows={workflows} runs={runs} live={live} onOpen={setOpenId} onNew={() => create(blank())} />}
      </div>
    </div>
  )
}
