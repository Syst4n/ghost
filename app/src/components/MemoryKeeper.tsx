import { useEffect, useState } from 'react'
import { Brain, ChevronRight, FileText } from 'lucide-react'
import { openFile } from './FileCard'
import { pageDetail, type KnowledgePage } from '../lib/knowledge'
import { hub } from '../lib/hub'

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

/** Settings > Memory: what the bots saved. There is no keeper switch any more (Owner, 7 Dec 2026: "if it's unnecessary
 *  remove it"): bots write a detail to the shared pages in the same reply when Owner asks them to remember it, the
 *  hub hands each bot the saved lines that match a message, and lines past their date move to the archive daily.
 *  The old keeper only re-read chats 8 minutes later for "Save to shared memory:" lines the bot had already saved. */
export function MemoryKeeperSettings() {
  const [folder, setFolder] = useState('')
  useEffect(() => { hub.rest<Pick<MemoryView, 'folder'>>('/api/memory').then((v) => setFolder(v.folder ?? '')).catch(() => {}) }, [])
  return (
    <div className="memory-keeper">
      <div className="notify-device card">
        <Brain size={18} />
        <div className="notify-device-text">
          <strong>How bots remember</strong>
          <small>
            Tell any bot to remember something and it saves your exact words to the shared pages in the same reply.
            Every bot reads them before it answers, and details tied to a date move to the archive once that date has passed.
          </small>
        </div>
      </div>
      <KnowledgePages />
      {folder && <div className="tile-desc">Pages are in {folder}.</div>}
    </div>
  )
}
