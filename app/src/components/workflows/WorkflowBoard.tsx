/** The workflow board: an endless dotted canvas you pan and zoom, steps you drag, arrows you draw from a step's right
 *  port to another step, a minimap, and the bottom toolbar (zoom, fit, tidy, minimap, add step, note).
 *  Ctrl+wheel zooms in small steps that glide (9 Dec 2026: one notch used to jump 2.7x); a wheel over a menu, a
 *  panel or a text box scrolls that, not the board; a line into a step that is working pulses like the Canvas. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Hand, LayoutDashboard, Map as MapIcon, Maximize, Minus, Plus, StickyNote } from 'lucide-react'
import {
  bounds, canConnect, clampZoom, connect, edgePath, fitCamera, moveNode, newNode, NODE_H, NODE_W, portAt, removeNodes, setField, tidy, zoomAt,
  type Branch, type Camera, type NodeKind, type WfRun, type Workflow,
} from '../../lib/workflows'
import { AddNodeMenu } from './AddNodeMenu'
import { WorkflowNodeCard } from './WorkflowNodeCard'

type Drag =
  | { kind: 'pan'; sx: number; sy: number; cam: Camera }
  | { kind: 'move'; id: string; sx: number; sy: number; nx: number; ny: number }
  | { kind: 'wire'; from: string; branch?: Branch; x: number; y: number }

interface Props {
  workflow: Workflow
  run?: WfRun
  running: boolean
  bots: { profile: string; name: string }[]
  onChange: (next: Workflow) => void
  onRunStep: (node: string) => void
  onAnswer: (node: string, approve: boolean) => void
  /** The colour of the bot that handles the workflow: the pulse on working lines. */
  accent?: string
}

/** Where a wheel scrolls its own content instead of moving the board. */
const OWN_SCROLL = '.wfp-add-menu, .wfp-history, .menu, textarea, .wfp-output, .wfp-attach-list, select'
/** Ctrl+wheel: about 12% per mouse notch, and trackpad pinches stay fine-grained. */
const WHEEL_ZOOM = 0.0012
/** The camera of each workflow while the app is open, so coming back to one shows it where you left it. */
const CAMERAS = new Map<string, Camera>()

/** A line from one step to the next. While the step it leads to is working, a pulse runs along it (the Canvas's). */
function Edge({ d, className, pulse, onPick }: { d: string; className: string; pulse: boolean; onPick: (e: ReactPointerEvent) => void }) {
  const ref = useRef<SVGPathElement>(null)
  const [len, setLen] = useState(0)
  useLayoutEffect(() => { if (pulse && ref.current) setLen(ref.current.getTotalLength()) }, [d, pulse])
  const style = { ['--len' as string]: `${len}px`, ['--dash' as string]: `${Math.min(90, Math.max(28, len * 0.22))}px` }
  return (
    <g>
      <path className="wfp-edge-hit" d={d} onPointerDown={onPick} />
      <path ref={ref} className={className} d={d} />
      {pulse && len > 0 && <>
        <path className="wfp-pulse wfp-halo" d={d} style={style} />
        <path className="wfp-pulse" d={d} style={style} />
      </>}
    </g>
  )
}

const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && !!target.closest('input, textarea, select, [contenteditable]')

function Minimap({ workflow, cam, size, onJump }: { workflow: Workflow; cam: Camera; size: { w: number; h: number }; onJump: (x: number, y: number) => void }) {
  const b = bounds(workflow.nodes)
  const view = { x: -cam.x / cam.zoom, y: -cam.y / cam.zoom, w: size.w / cam.zoom, h: size.h / cam.zoom }
  const x0 = Math.min(b.x, view.x) - 40
  const y0 = Math.min(b.y, view.y) - 40
  const w = Math.max(b.x + b.w, view.x + view.w) + 40 - x0
  const h = Math.max(b.y + b.h, view.y + view.h) + 40 - y0
  return (
    <svg className="wfp-minimap" viewBox={`${x0} ${y0} ${w} ${h}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Minimap"
      onPointerDown={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        const scale = Math.max(w / r.width, h / r.height)
        onJump(x0 + (e.clientX - r.left - (r.width - w / scale) / 2) * scale, y0 + (e.clientY - r.top - (r.height - h / scale) / 2) * scale)
      }}>
      {workflow.nodes.map((n) => <rect key={n.id} className={`mm-node kind-${n.kind}`} x={n.x} y={n.y} width={NODE_W} height={NODE_H} rx={14} />)}
      <rect className="mm-view" x={view.x} y={view.y} width={view.w} height={view.h} rx={10} />
    </svg>
  )
}

export function WorkflowBoard({ workflow, run, running, bots, onChange, onRunStep, onAnswer, accent }: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const [cam, setCamRaw] = useState<Camera>(() => CAMERAS.get(workflow.id) ?? { x: 80, y: 120, zoom: 1 })
  const camRef = useRef(cam)
  camRef.current = cam
  const glide = useRef<{ zoom: number; px: number; py: number; frame: number } | undefined>(undefined)
  const setCam = useCallback((next: Camera | ((c: Camera) => Camera)) => {
    if (glide.current) { cancelAnimationFrame(glide.current.frame); glide.current = undefined }
    setCamRaw(next)
  }, [])
  const [size, setSize] = useState({ w: 1000, h: 700 })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [edgePick, setEdgePick] = useState<string>()
  const [drag, setDrag] = useState<Drag>()
  const [adding, setAdding] = useState(false)
  const [minimap, setMinimap] = useState(true)
  const latest = useRef(workflow)
  latest.current = workflow

  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // A newly opened workflow starts fitted to the window; one seen before keeps its view.
  useEffect(() => {
    const el = wrap.current
    const seen = CAMERAS.get(workflow.id)
    if (seen) setCam(seen)
    else if (el) setCam(fitCamera(latest.current.nodes, el.clientWidth, el.clientHeight))
    setSelected(new Set())
  }, [workflow.id, setCam])
  useEffect(() => { CAMERAS.set(workflow.id, cam) }, [workflow.id, cam])
  useEffect(() => () => { if (glide.current) cancelAnimationFrame(glide.current.frame) }, [])

  /** Zoom toward `target` around a point on screen, a little each frame, so wheel notches and buttons glide. */
  const zoomTo = useCallback((target: number, px: number, py: number) => {
    const g = glide.current ?? { zoom: camRef.current.zoom, px, py, frame: 0 }
    g.zoom = clampZoom(target)
    g.px = px
    g.py = py
    if (glide.current) return
    glide.current = g
    const step = () => {
      const now = camRef.current
      const gap = g.zoom - now.zoom
      const next = Math.abs(gap) < 0.002 ? g.zoom : now.zoom + gap * 0.22
      const moved = zoomAt(now, next, g.px, g.py)
      camRef.current = moved
      setCamRaw(moved)
      if (next === g.zoom) { glide.current = undefined; return }
      g.frame = requestAnimationFrame(step)
    }
    g.frame = requestAnimationFrame(step)
  }, [])

  // A native wheel listener (React's is passive): Ctrl+wheel must not zoom the whole app window.
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      const zoom = e.ctrlKey || e.metaKey
      if (!zoom && e.target instanceof Element && e.target.closest(OWN_SCROLL)) return
      e.preventDefault()
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
      const r = el.getBoundingClientRect()
      if (zoom) {
        const from = glide.current?.zoom ?? camRef.current.zoom
        zoomTo(from * Math.exp(-e.deltaY * scale * WHEEL_ZOOM), e.clientX - r.left, e.clientY - r.top)
      } else setCam((c) => ({ ...c, x: c.x - e.deltaX * scale, y: c.y - e.deltaY * scale }))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [zoomTo, setCam])

  const toBoard = useCallback((clientX: number, clientY: number) => {
    const r = wrap.current!.getBoundingClientRect()
    return { x: (clientX - r.left - cam.x) / cam.zoom, y: (clientY - r.top - cam.y) / cam.zoom }
  }, [cam])

  useEffect(() => {
    if (!drag) return
    const move = (e: PointerEvent) => {
      if (drag.kind === 'pan') setCam({ ...drag.cam, x: drag.cam.x + e.clientX - drag.sx, y: drag.cam.y + e.clientY - drag.sy })
      else if (drag.kind === 'move') {
        onChange(moveNode(latest.current, drag.id, drag.nx + (e.clientX - drag.sx) / cam.zoom, drag.ny + (e.clientY - drag.sy) / cam.zoom))
      } else setDrag({ ...drag, ...toBoard(e.clientX, e.clientY) })
    }
    const up = () => setDrag(undefined)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
  }, [drag, cam.zoom, onChange, toBoard])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return
      if ((e.key === 'Delete' || e.key === 'Backspace') && (selected.size || edgePick)) {
        e.preventDefault()
        const wf = latest.current
        onChange(edgePick ? { ...wf, edges: wf.edges.filter((x) => x.id !== edgePick) } : removeNodes(wf, selected))
        setSelected(new Set())
        setEdgePick(undefined)
      }
      if (e.key === 'Escape' && (adding || selected.size || edgePick)) {
        e.stopPropagation()  // Escape clears the board first; only a second one leaves the page
        setSelected(new Set()); setEdgePick(undefined); setAdding(false)
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [selected, edgePick, adding, onChange])

  const zoomBy = (factor: number) => zoomTo((glide.current?.zoom ?? cam.zoom) * factor, size.w / 2, size.h / 2)
  const fit = () => setCam(fitCamera(workflow.nodes, size.w, size.h))
  const add = (kind: NodeKind) => {
    const at = { x: (size.w / 2 - cam.x) / cam.zoom - NODE_W / 2, y: (size.h / 2 - cam.y) / cam.zoom - NODE_H / 2 }
    const node = newNode(kind, at.x + (workflow.nodes.length % 4) * 24, at.y + (workflow.nodes.length % 4) * 24)
    onChange({ ...workflow, nodes: [...workflow.nodes, node] })
    setSelected(new Set([node.id]))
    setAdding(false)
  }

  const onField = useCallback((id: string, key: string, value: string) => onChange(setField(latest.current, id, key, value)), [onChange])
  const onGrab = useCallback((e: ReactPointerEvent, id: string) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const n = latest.current.nodes.find((x) => x.id === id)
    if (!n) return
    setSelected((s) => (e.shiftKey ? new Set([...s, id]) : new Set([id])))
    setEdgePick(undefined)
    setDrag({ kind: 'move', id, sx: e.clientX, sy: e.clientY, nx: n.x, ny: n.y })
  }, [])
  const onPortOut = useCallback((e: ReactPointerEvent, id: string, branch?: Branch) => {
    e.stopPropagation()
    const r = wrap.current!.getBoundingClientRect()
    setDrag({ kind: 'wire', from: id, branch, x: (e.clientX - r.left - cam.x) / cam.zoom, y: (e.clientY - r.top - cam.y) / cam.zoom })
  }, [cam])
  const onPortIn = useCallback((id: string) => {
    if (drag?.kind !== 'wire') return
    if (canConnect(latest.current, drag.from, id, drag.branch)) onChange(connect(latest.current, drag.from, id, drag.branch))
    setDrag(undefined)
  }, [drag, onChange])

  const byId = new Map(workflow.nodes.map((n) => [n.id, n]))
  const wireFrom = drag?.kind === 'wire' ? byId.get(drag.from) : undefined
  return (
    <div ref={wrap} className={`wfp-board${drag?.kind === 'pan' ? ' panning' : ''}`}
      style={{ backgroundPosition: `${cam.x}px ${cam.y}px`, backgroundSize: `${22 * cam.zoom}px ${22 * cam.zoom}px`,
        ...(accent ? { ['--wfp-accent' as string]: accent } : {}) }}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest('.wfp-node, .wfp-toolbar, .wfp-minimap, .wfp-add-menu, .menu-scrim, .wfp-edge-hit, .wfp-actions, .wfp-history')) return
        setSelected(new Set())
        setEdgePick(undefined)
        setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, cam })
      }}>
      <div className="wfp-layer" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})` }}>
        <svg className="wfp-edges" aria-hidden="true">
          {workflow.edges.map((e) => {
            const a = byId.get(e.from)
            const b = byId.get(e.to)
            if (!a || !b) return null
            const p = portAt(a, 'out', e.branch)
            const q = portAt(b, 'in')
            const d = edgePath(p.x, p.y, q.x, q.y)
            const step = run?.steps[e.from]
            const lit = step?.state === 'done' && (!e.branch || step.branch === e.branch)
            const next = run?.steps[e.to]?.state
            const pulse = lit && (next === 'running' || next === 'waiting')
            return (
              <Edge key={e.id} d={d} pulse={pulse}
                className={`wfp-edge${e.branch ? ` branch-${e.branch}` : ''}${lit ? ' lit' : ''}${edgePick === e.id ? ' picked' : ''}`}
                onPick={(ev) => { ev.stopPropagation(); setEdgePick(e.id); setSelected(new Set()) }} />
            )
          })}
          {wireFrom && drag?.kind === 'wire' && (() => {
            const p = portAt(wireFrom, 'out', drag.branch)
            return <path className="wfp-edge wiring" d={edgePath(p.x, p.y, drag.x, drag.y)} />
          })()}
        </svg>
        {workflow.nodes.map((n) => (
          <WorkflowNodeCard key={n.id} node={n} bots={bots} step={run?.steps[n.id]} selected={selected.has(n.id)} running={running}
            onField={onField} onGrab={onGrab} onPortOut={onPortOut} onPortIn={onPortIn} onRunStep={onRunStep} onAnswer={onAnswer} />
        ))}
      </div>
      {minimap && workflow.nodes.length > 0 && <Minimap workflow={workflow} cam={cam} size={size}
        onJump={(x, y) => setCam((c) => ({ ...c, x: size.w / 2 - x * c.zoom, y: size.h / 2 - y * c.zoom }))} />}
      <div className="wfp-toolbar">
        <button className="icon-btn" onClick={() => zoomBy(1 / 1.2)} aria-label="Zoom out"><Minus size={15} /></button>
        <button className="wfp-zoom" onClick={() => zoomTo(1, size.w / 2, size.h / 2)} aria-label="Zoom to 100%">{Math.round(cam.zoom * 100)}%</button>
        <button className="icon-btn" onClick={() => zoomBy(1.2)} aria-label="Zoom in"><Plus size={15} /></button>
        <span className="wfp-sep" />
        <button className="icon-btn" onClick={fit} aria-label="Fit to window" data-tip="Fit to window"><Maximize size={15} /></button>
        <button className="icon-btn" onClick={() => { onChange(tidy(workflow)); requestAnimationFrame(fit) }} aria-label="Tidy up" data-tip="Tidy up">
          <LayoutDashboard size={15} /></button>
        <button className={`icon-btn${minimap ? ' on' : ''}`} onClick={() => setMinimap(!minimap)} aria-label="Minimap" data-tip="Minimap"><MapIcon size={15} /></button>
        <span className="wfp-hand" data-tip="Drag the background to move around"><Hand size={15} /></span>
        <span className="wfp-sep" />
        <button className="icon-btn" onClick={() => add('note')} aria-label="Add a note" data-tip="Note"><StickyNote size={15} /></button>
        <button className="pill-btn primary wfp-add-btn" onClick={() => setAdding(true)}><Plus size={15} /> Add step</button>
      </div>
      {adding && <AddNodeMenu onPick={add} onClose={() => setAdding(false)} />}
    </div>
  )
}
