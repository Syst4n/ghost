/** The workflows list down the left of the Workflows page (Owner, 9 Dec 2026): every workflow with its state, running
 *  ones first and glowing, New, Delete (asks once, in the row), Show more / Show less, and a button that folds the
 *  list away so the board gets the whole width. */
import { useState } from 'react'
import { PanelLeftClose, Plus, Trash2 } from 'lucide-react'
import { botTint } from '../../lib/avatarShapes'
import type { Bot } from '../../types'
import { triggerWords, type WfRun, type Workflow } from '../../lib/workflows'

const FIRST = 8

function ago(seconds: number): string {
  const s = Math.max(0, Date.now() / 1000 - seconds)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}

/** One line under a workflow's name: what it is doing now, or when it runs and how it last went. */
export function workflowLine(w: Workflow, live?: WfRun, last?: WfRun): string {
  if (live) {
    const steps = w.nodes.filter((n) => n.kind !== 'note' && n.kind !== 'trigger').length
    const done = Object.entries(live.steps).filter(([id, s]) => s.state === 'done' && w.nodes.find((n) => n.id === id)?.kind !== 'trigger').length
    const waiting = Object.values(live.steps).some((s) => s.state === 'waiting')
    return waiting ? 'Waiting for your OK' : `Running · ${Math.min(done, steps)} of ${steps} steps`
  }
  const trigger = w.nodes.find((n) => n.kind === 'trigger')
  const when = w.active && trigger?.fields.trigger === 'schedule' ? triggerWords(trigger.fields) : w.active ? 'On' : 'Paused'
  return last ? `${when} · ${last.state === 'done' ? 'ran' : last.state} ${ago(last.finished ?? last.started)}` : when
}

interface Props {
  workflows: Workflow[]
  live: Record<string, WfRun>
  runs: Record<string, WfRun[]>
  bots: Bot[]
  current?: string
  onOpen: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
  onHide: () => void
}

export function WorkflowList({ workflows, live, runs, bots, current, onOpen, onNew, onDelete, onHide }: Props) {
  const [more, setMore] = useState(false)
  const [asking, setAsking] = useState<string>()
  // Running first, then the newest edits; the open one always shows even past the fold.
  const sorted = [...workflows].sort((a, b) => Number(!!live[b.id]) - Number(!!live[a.id]) || (b.updated ?? 0) - (a.updated ?? 0))
  const shown = more ? sorted : sorted.filter((w, i) => i < FIRST || w.id === current)
  return (
    <aside className="wfp-list" aria-label="Workflows">
      <div className="wfp-list-head drag" data-tauri-drag-region>
        <b>Workflows</b>
        <span className="wfp-list-count">{workflows.length}</span>
        <button className="icon-btn no-drag" onClick={onNew} aria-label="New workflow" data-tip="New workflow"><Plus size={16} /></button>
        <button className="icon-btn no-drag" onClick={onHide} aria-label="Hide the list" data-tip="Hide the list"><PanelLeftClose size={16} /></button>
      </div>
      <div className="wfp-list-body">
        {shown.map((w) => {
          const run = live[w.id]
          const lead = bots.find((b) => b.profile === w.lead)
          const tint = (lead && botTint(lead)) || 'var(--success)'
          return (
            <div key={w.id} className={`wfp-row${w.id === current ? ' on' : ''}${run ? ' running' : ''}`} style={{ ['--glow' as string]: tint }}>
              <button className="wfp-row-main" onClick={() => onOpen(w.id)} aria-current={w.id === current ? 'page' : undefined}>
                <span className={`wfp-state-dot${run ? ' live' : w.active ? ' on' : ''}`} aria-hidden="true" />
                <span className="wfp-row-text">
                  <b>{w.name}</b>
                  <small>{workflowLine(w, run, runs[w.id]?.[0])}{lead ? ` · ${lead.name}` : ''}</small>
                </span>
              </button>
              {asking === w.id ? (
                <span className="wfp-row-ask">
                  <button className="wfp-row-del" onClick={() => { setAsking(undefined); onDelete(w.id) }}>Delete</button>
                  <button className="wfp-row-keep" onClick={() => setAsking(undefined)}>Keep</button>
                </span>
              ) : (
                <button className="icon-btn wfp-row-x" onClick={() => setAsking(w.id)} aria-label={`Delete ${w.name}`} data-tip="Delete"><Trash2 size={14} /></button>
              )}
            </div>
          )
        })}
        {workflows.length > FIRST && (
          <button className="wfp-more" onClick={() => setMore(!more)}>{more ? 'Show less' : `Show ${workflows.length - FIRST} more`}</button>
        )}
        {!workflows.length && <p className="wfp-note wfp-list-empty">No workflows yet. Make one with +, or ask a bot in its chat.</p>}
      </div>
    </aside>
  )
}
