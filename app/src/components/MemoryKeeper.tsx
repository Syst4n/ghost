import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Dialog } from './NewBotDialog'
import { ask } from '../lib/ask'
import { groupPages, pageDetail, type KnowledgePage } from '../lib/knowledge'
import { hub } from '../lib/hub'
import { keptRead, read } from '../lib/settingsReads'

export interface MemoryView {
  enabled: boolean
  writer: string
  writers: { profile: string; name: string; model: string }[]
  lastRun?: number
  recent: { at: number; bot: string; line: string }[]
  folder: string
  ran?: { saved?: string[]; skipped?: string; error?: string; bot?: string } | null
}

/** One page, a line at a time: fix or delete a line, or the whole page (the iPhone has had this since 24 Nov 2026). */
function PageEditor({ page, onClose }: { page: KnowledgePage; onClose: (changed: boolean) => void }) {
  const [text, setText] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    hub.rest<{ text: string }>(`/api/knowledge/page?name=${encodeURIComponent(page.name)}`).then((r) => { setText(r.text); setSaved(r.text) }, (e: Error) => setError(e.message))
  }, [page.name])
  const send = async (body: object) => {
    setBusy(true)
    try { await hub.rest('/api/knowledge/page', { name: page.name, ...body }); onClose(true) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <Dialog title={page.title} onClose={() => onClose(false)} wide>
      <div className="skill-editor">
        <div className="tile-desc">{pageDetail(page)}. What you delete here is gone for every bot.</div>
        {error && <div className="form-error">{error}</div>}
        {text === null ? !error && <div className="empty-note">Loading…</div> : <textarea className="field know-text" rows={16} value={text} aria-label={page.title} onChange={(e) => setText(e.target.value)} />}
        <div className="dialog-foot skill-foot">
          <button type="button" className="pill-btn sm danger" disabled={busy || text === null}
            onClick={() => void ask(`Delete the page “${page.title}”? Every line on it is removed from the bots' memory.`, { confirm: 'Delete', danger: true }).then((yes) => { if (yes) void send({ delete: true }) })}><Trash2 size={14} /> Delete page</button>
          <div className="skill-foot-right">
            <button type="button" className="pill-btn" onClick={() => onClose(false)}>Close</button>
            <button type="button" className="pill-btn primary" disabled={busy || text === null || text === saved} onClick={() => void send({ text })}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      </div>
    </Dialog>
  )
}

/** Settings > Customize Bots: what the bots saved, in groups. Bots write a detail to the shared pages in the same reply when Owner asks them to
 *  remember it, the hub hands each bot the saved lines that match a message, and lines past their date move to the archive daily. */
export function MemoryKeeperSettings() {
  const [pages, setPages] = useState<KnowledgePage[] | null>(() => keptRead<{ pages: KnowledgePage[] }>('/api/knowledge')?.pages ?? null)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<KnowledgePage | null>(null)
  const load = () => read<{ pages: KnowledgePage[] }>('/api/knowledge').then((d) => setPages(d.pages), () => setPages((now) => now ?? []))
  useEffect(() => { void load() }, [])
  const groups = groupPages(pages ?? [], q)
  return (
    <div className="memory-keeper">
      <p className="page-note-line">Tell any bot to remember something and it lands on one of these pages. Details tied to a date leave by themselves once it has passed. Click a page to fix or delete a line.</p>
      <input className="field" type="search" placeholder="Find a page" aria-label="Find a page" value={q} onChange={(e) => setQ(e.target.value)} />
      {pages && !groups.length && <div className="tile-desc">{q ? 'No page with that name.' : 'No pages yet. Bots add them when they learn something you may need again.'}</div>}
      {groups.map((g) => (
        <section key={g.id} className="know-group">
          <h3>{g.title}</h3>
          <p className="page-note-line">{g.note}</p>
          <div className="know-grid">
            {g.pages.map((p) => <button key={p.name} type="button" className="card know-page" onClick={() => setOpen(p)}><strong>{p.title}</strong><small>{g.id === 'empty' ? 'Nothing yet' : pageDetail(p)}</small></button>)}
          </div>
        </section>
      ))}
      {open && <PageEditor page={open} onClose={(changed) => { setOpen(null); if (changed) void load() }} />}
    </div>
  )
}
