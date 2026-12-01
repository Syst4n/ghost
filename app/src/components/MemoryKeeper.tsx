import { useEffect, useState } from 'react'
import { Brain, ChevronRight, FileText } from 'lucide-react'
import { openFile } from './FileCard'
import { pageDetail, type KnowledgePage } from '../lib/knowledge'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'

export interface MemoryView {
  enabled: boolean
  writer: string
  writers: { profile: string; name: string; model: string }[]
  lastRun?: number
  recent: { at: number; bot: string; line: string }[]
  folder: string
  ran?: { saved?: string[]; skipped?: string; error?: string; bot?: string } | null
}

/** What the bots know: the shared knowledge pages, newest first. A page opens in the file viewer (read only). */
export function KnowledgePages() {
  const [pages, setPages] = useState<KnowledgePage[] | null>(null)
  useEffect(() => { hub.rest<{ pages: KnowledgePage[] }>('/api/knowledge').then((d) => setPages(d.pages)).catch(() => setPages([])) }, [])
  if (!pages) return null
  return (
    <>
      <h3 className="notify-label">What the bots know</h3>
      {pages.length ? (
        <div className="card card-list knowledge-pages">
          {pages.map((p) => (
            <button key={p.name} type="button" className="knowledge-page"
              onClick={() => openFile({ name: p.name, url: hub.localFile(p.path), mime: 'text/markdown' })}>
              <FileText size={16} />
              <span className="knowledge-page-text">
                <strong>{p.title}</strong>
                <small>{pageDetail(p)}</small>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      ) : <div className="tile-desc">No pages yet. Bots add them when they learn something you may need again.</div>}
    </>
  )
}

/** Settings > Memory: the memory keeper that files important details into the shared knowledge pages. */
export function MemoryKeeperSettings() {
  const say = useGroove((s) => s.say)
  const [view, setView] = useState<MemoryView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { hub.rest<MemoryView>('/api/memory').then(setView).catch((e: Error) => setError(e.message)) }, [])
  const change = async (body: Record<string, unknown>) => {
    setBusy(true)
    try {
      const v = await hub.rest<MemoryView>('/api/memory', body)
      setView(v)
      if (v.ran) say(v.ran.error ? `Not read: ${v.ran.error}` : v.ran.saved?.length ? `Saved ${v.ran.saved.length} detail(s) from ${v.ran.bot}` : `Nothing new to save${v.ran.skipped ? ` (${v.ran.skipped})` : ''}`)
    } catch (e) {
      say((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (error) return <div className="form-error">Memory keeper unavailable: {error}</div>
  return (
    <div className="memory-keeper">
      <div className="notify-device card">
        <Brain size={18} />
        <div className="notify-device-text">
          <strong>Memory keeper</strong>
          <small>
            To save a lasting detail for every bot, start a message with “Save to shared memory:” and include the detail.
            The keeper files your exact words under a topic. Only a cloud model writes memory — small and local models
            only read it, so they can’t fill the pages with junk.
          </small>
        </div>
        <button className="switch" role="switch" aria-checked={view?.enabled ?? false} aria-label="Memory keeper" disabled={busy || !view}
          onClick={() => void change({ enabled: !view?.enabled })} />
      </div>
      {view && (
        <label className="form-row">
          <span className="label">Written by</span>
          <select className="field" value={view.writer || ''} disabled={busy} onChange={(e) => void change({ writer: e.target.value })}>
            <option value="">Each chat’s own cloud model</option>
            {view.writers.map((w) => <option key={w.profile} value={w.profile}>{w.name} ({w.model})</option>)}
          </select>
        </label>
      )}
      {view && !view.writers.length && <div className="tile-desc">No bot is on a cloud model, so nothing is saved. Put a bot on a cloud model to turn memory on.</div>}
      <div className="memory-actions">
        <button className="pill-btn sm" disabled={busy || !view} onClick={() => void change({ run: true })}>{busy ? 'Checking…' : 'Check save requests now'}</button>
        {view?.lastRun ? <span className="tile-desc">Last read {new Date(view.lastRun * 1000).toLocaleString()}</span> : null}
      </div>
      {view?.recent.length ? (
        <>
          <h3 className="notify-label">Recently saved</h3>
          <div className="card card-list memory-recent">
            {view.recent.map((r, i) => (
              <div key={i} className="memory-line"><strong>{r.bot}</strong><span>{r.line.replace(/^[a-z-]+\.md: - \d{4}-\d{2}-\d{2}: /, '').replace(/ \(from: chat with .*\)$/, '').replace(/ \[until (\d{4}-\d{2}-\d{2})\]/, ' (until $1)')}</span></div>
            ))}
          </div>
        </>
      ) : null}
      <KnowledgePages />
      {view && <div className="tile-desc">Pages are in {view.folder}. Bots read them before they answer.</div>}
    </div>
  )
}
