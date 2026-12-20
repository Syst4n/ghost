import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { subscribeUploadTypes, uploadType, uploadTypesVersion } from '../lib/uploadTypes'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { DocIcon } from './DocIcon'
import { ChevronLeft, ChevronRight, CornerUpLeft, Download, ExternalLink, File, FileText, Film, Globe, Music, Sheet, X } from 'lucide-react'
import { downloadFile, extOf, fileKind, fileMissing, fileSubtitle, type FileKind } from '../lib/files'
import { columnName, isTable, loadTable, type Sheet as TableSheet } from '../lib/tables'
import { Markdown, SaveImage } from './Markdown'
import { usePhoneBackDismiss } from '../lib/phoneBack'
import { isPageApp, isPageDoc, isPageFile, pageAppTitle, pageViewUrl } from '../lib/page'
import { pageFileTitle } from '../lib/files'
import { PageDocView, PagePreview, usePage } from './PageDoc'
import { computerWord } from '../lib/hub'

/** One file in a chat, whoever sent it. `url` is ready to load (already carries the hub token). */
export interface FileRef {
  name: string
  url: string
  mime?: string
  size?: number
}

const ICON: Record<FileKind, typeof File> = { image: File, page: Globe, pdf: FileText, audio: Music, video: Film, data: Sheet, text: FileText, file: File }

/** Images open in the lightbox; pages, documents, PDFs, tables, video and audio in the viewer; anything else is downloaded. */
export function openFile(file: FileRef) {
  const kind = fileKind(file.name, file.mime)
  if (kind === 'image') window.dispatchEvent(new CustomEvent('groove:lightbox', { detail: file.url }))
  else if (kind !== 'file' && extOf(file.name) !== 'xls') window.dispatchEvent(new CustomEvent<FileRef>('groove:page', { detail: file }))
  // Zip files, installers and other kinds Ghost Bot can't show are saved, so they land in Downloads (24 Nov 2026).
  else downloadFile(file)
}

/** The same card on desktop and phone: type tile, name, one quiet line of detail. */
export function FileCard({ file: given }: { file: FileRef }) {
  useSyncExternalStore(subscribeUploadTypes, uploadTypesVersion)
  const file = { ...given, mime: uploadType(given.url) ?? given.mime }
  const kind = fileKind(file.name, file.mime)
  const Icon = ICON[kind]
  const [missing, setMissing] = useState(false)
  useEffect(() => { let live = true; void fileMissing(given.url).then((m) => live && setMissing(m)); return () => { live = false } }, [given.url])
  if (missing) {
    return (
      <div className="file-card-row">
        <div className="file-card missing" aria-label={`${file.name} is not on the ${computerWord()}`}>
          <span className="file-card-tile doc" aria-hidden="true"><DocIcon name={file.name} mime={file.mime} size={32} /></span>
          <span className="file-card-text">
            <span className="file-card-name">{file.name}</span>
            <span className="file-card-sub">Not found on the {computerWord()}: the bot didn't save it</span>
          </span>
        </div>
      </div>
    )
  }
  return (
    <div className="file-card-row">
      <button type="button" className={`file-card kind-${kind}`} onClick={() => openFile(file)} aria-label={file.name}>
        <span className="file-card-tile doc" aria-hidden="true">
          {kind === 'image' ? <Icon size={18} strokeWidth={1.9} /> : <DocIcon name={file.name} mime={file.mime} size={32} />}
        </span>
        <span className="file-card-text">
          <span className="file-card-name">{file.name}</span>
          <span className="file-card-sub">{fileSubtitle(file.name, file.mime, file.size)}</span>
        </span>
      </button>
      <button type="button" className="file-dl" onClick={() => downloadFile(file)} aria-label={`Download ${file.name}`}>
        <Download size={16} />
      </button>
    </div>
  )
}

/** A sent or generated picture: rounded, capped in size, opens full screen. */
export function ImageCard({ file }: { file: FileRef }) {
  const [broken, setBroken] = useState(false)
  if (broken) return <FileCard file={file} />
  return (
    <span className="image-save-wrap">
      <button type="button" className="image-card" onClick={() => openFile(file)} aria-label={`Open image: ${file.name}`}>
        <img src={file.url} alt={file.name} loading="lazy" onError={() => setBroken(true)} />
      </button>
      <SaveImage file={file} />
    </span>
  )
}


/** Open pictures full screen; with several, the arrows move between them. */
export function openGallery(list: string[], at = 0) {
  window.dispatchEvent(new CustomEvent('groove:lightbox', { detail: list.length > 1 ? { list, at } : list[at] }))
}

/** A small Reply button beside a file or picture (PC; the iPhone swipes the card). Shows while the card is hovered. */
function WithReply({ snippet, onReply, children }: { snippet: string; onReply?: (snippet: string) => void; children: ReactNode }) {
  if (!onReply) return <>{children}</>
  return (
    <div className="file-reply-row">
      {children}
      <button type="button" className="msg-action card-reply" onClick={() => onReply(snippet)} aria-label="Reply to this file">
        <CornerUpLeft size={15} />
      </button>
    </div>
  )
}

/** What a reply to a file quotes, the same words as the iPhone: "📷 Photo", "📷 3 photos", "📄 report.pdf". */
export const fileSnippet = (name: string) => `\u{1F4C4} ${name}`
export const photoSnippet = (count: number) => (count > 1 ? `\u{1F4F7} ${count} photos` : '\u{1F4F7} Photo')

/**
 * Several pictures in one message: one big picture at a time, swiped sideways (touch, trackpad, or the arrows on
 * hover), with dots and "2 / 5" so you know there are more (Owner, 20 Dec 2026). Tapping opens the full-screen
 * gallery at that picture.
 */
function PhotoStrip({ pics }: { pics: FileRef[] }) {
  const strip = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(0)
  const urls = pics.map((p) => p.url)
  const go = (i: number) => {
    const el = strip.current
    if (!el) return
    const to = Math.max(0, Math.min(pics.length - 1, i))
    el.scrollTo({ left: to * el.clientWidth, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  return (
    <div className="photo-strip" onKeyDown={(e) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); go(at + 1) }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1) }
    }}>
      <div className="photo-strip-track" ref={strip} onScroll={(e) => {
        const el = e.currentTarget
        const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth))
        if (i !== at) setAt(i)
      }}>
        {pics.map((p, i) => (
          <span key={p.url} className="image-save-wrap tile photo-strip-page">
            <button type="button" className="image-tile" onClick={() => openGallery(urls, i)} aria-label={`Open picture ${i + 1} of ${pics.length}: ${p.name}`}>
              <img src={p.url} alt="" loading={i < 2 ? 'eager' : 'lazy'} draggable={false} />
            </button>
            <SaveImage file={p} />
          </span>
        ))}
      </div>
      <span className="photo-strip-count" aria-hidden="true">{at + 1} / {pics.length}</span>
      {at > 0 && <button type="button" className="photo-strip-nav prev" onClick={() => go(at - 1)} aria-label="Previous picture"><ChevronLeft size={18} /></button>}
      {at < pics.length - 1 && <button type="button" className="photo-strip-nav next" onClick={() => go(at + 1)} aria-label="Next picture"><ChevronRight size={18} /></button>}
      <span className="photo-strip-dots" aria-hidden="true">
        {pics.map((p, i) => <i key={p.url} className={i === at ? 'on' : undefined} />)}
      </span>
    </div>
  )
}

export function FileGroup({ files, onReply }: { files: FileRef[]; onReply?: (snippet: string) => void }) {
  const pics = files.filter((f) => fileKind(f.name, f.mime) === 'image')
  const docs = files.filter((f) => fileKind(f.name, f.mime) !== 'image')
  return (
    <>
      {pics.length === 1 && <WithReply snippet={photoSnippet(1)} onReply={onReply}><ImageCard file={pics[0]!} /></WithReply>}
      {pics.length > 1 && (
        <WithReply snippet={photoSnippet(pics.length)} onReply={onReply}><PhotoStrip pics={pics} /></WithReply>
      )}
      {docs.map((f) => (
        <WithReply key={f.url} snippet={fileSnippet(f.name)} onReply={onReply}>
          {isPageFile(f.name) ? <PageCard file={f} /> : <FileCard file={f} />}
        </WithReply>
      ))}
    </>
  )
}

/** "groove-project-status_demo.html" -> "Ghost Bot project status demo" until the page's own <title> is read. */
const pageName = (name: string) => {
  const base = name.replace(/\.html?$/i, '').replace(/[-_]+/g, ' ').trim()
  return base ? base[0]!.toUpperCase() + base.slice(1) : 'Page'
}

/**
 * A page a bot made, shown like Grok's Pages: a live preview of the top of the page and its title. Tapping opens
 * it full size. The bot edits the same file when asked to change it, and the preview follows: it checks the file
 * every 15 seconds while the window is visible and reloads when it changed.
 */
export function PageCard({ file }: { file: FileRef }) {
  const target = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const node = target.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return
    }
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: '240px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const title = pageFileTitle(file.name)
  return (
    <div ref={target}>
      {near ? (isPageDoc(file.name) ? <DocPageCard file={file} /> : <HtmlPageCard file={file} />) : (
        <div className="file-card-row">
          <button type="button" className="page-card" onClick={() => openFile(file)} aria-label={'Open page: ' + title}>
            <span className="page-card-preview" aria-hidden="true" />
            <span className="page-card-foot">
              <DocIcon kind="page" size={34} />
              <span className="file-card-text"><span className="page-card-name">{title}</span><span className="page-card-sub">Page</span></span>
            </span>
          </button>
        </div>
      )}
    </div>
  )
}

/** A page in the new format: the preview is drawn from the page itself (title, lead, first numbers) and follows edits. */
function DocPageCard({ file }: { file: FileRef }) {
  const { page, error } = usePage(file.url, 15000)
  const title = page?.title ?? pageName(file.name.replace(/\.page\.json$/i, ''))
  return (
    <div className="file-card-row">
      <button type="button" className="page-card" onClick={() => openFile(file)} aria-label={`Open page: ${title}`}>
        <span className="page-card-preview doc" aria-hidden="true">
          {page ? <PagePreview page={page} /> : <span className="page-note">{error || <span className="spinner" />}</span>}
        </span>
        <span className="page-card-foot">
          <DocIcon kind="page" size={34} />
          <span className="file-card-text">
            <span className="page-card-name">{title}</span>
            <span className="page-card-sub">Page</span>
          </span>
        </span>
      </button>
    </div>
  )
}

/** Watches a bot's file and returns its last-changed stamp, so frames showing it reload after an edit. */
function useFileVersion(url: string, everyMs: number, onText?: (text: string) => void) {
  const [version, setVersion] = useState('')
  useEffect(() => {
    let previous = ''
    let busy = false
    const abort = new AbortController()
    const check = async () => {
      if (busy || document.visibilityState !== 'visible') return
      busy = true
      try {
        const r = await fetch(url, { cache: 'no-store', method: onText ? 'GET' : 'HEAD', signal: abort.signal })
        if (!r.ok) return
        const stamp = r.headers.get('etag') ?? r.headers.get('last-modified') ?? ''
        if (onText && (!stamp || stamp !== previous)) onText(await r.text())
        if (previous && stamp && stamp !== previous) setVersion(stamp)
        previous = stamp
      } catch { /* the hub went away; keep the last preview */ }
      finally { busy = false }
    }
    void check()
    const t = window.setInterval(() => void check(), everyMs)
    return () => { abort.abort(); window.clearInterval(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, everyMs])
  return version
}

const withVersion = (url: string, version: string) => (version ? `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(version)}` : url)

/** A React page (.page.tsx) open in the viewer: drawn by the page runtime in a sandboxed frame, reloaded after edits. */
function AppFrame({ file }: { file: FileRef }) {
  const version = useFileVersion(file.url, 4000)
  const src = withVersion(pageViewUrl(file.url), version)
  return <iframe key={src} className="page-frame app" src={src} title={file.name} sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" />
}

function HtmlPageCard({ file }: { file: FileRef }) {
  const app = isPageApp(file.name)
  const [title, setTitle] = useState(pageFileTitle(file.name))
  const version = useFileVersion(file.url, 15000, (text) => {
    const found = app ? pageAppTitle(text) : /<title[^>]*>([^<]{1,120})<\/title>/i.exec(text)?.[1]?.trim()
    if (found) setTitle(found)
  })
  const src = withVersion(app ? `${pageViewUrl(file.url)}&card=1` : file.url, version)
  return (
    <div className="file-card-row">
      <button type="button" className="page-card" onClick={() => openFile(file)} aria-label={`Open page: ${title}`}>
        <span className="page-card-preview" aria-hidden="true">
          <iframe key={src} src={src} title="" tabIndex={-1} sandbox="allow-scripts" referrerPolicy="no-referrer" loading="lazy" />
        </span>
        <span className="page-card-foot">
          <DocIcon kind="page" size={34} />
          <span className="file-card-text">
            <span className="page-card-name">{title}</span>
            <span className="page-card-sub">Page</span>
          </span>
        </span>
      </button>
    </div>
  )
}

export function FileOrImage({ file }: { file: FileRef }) {
  return fileKind(file.name, file.mime) === 'image' ? <ImageCard file={file} /> : <FileCard file={file} />
}

/** A spreadsheet view: sticky column letters and row numbers, one tab per sheet. */
function TableBody({ file }: { file: FileRef }) {
  const [sheets, setSheets] = useState<TableSheet[] | null>(null)
  const [error, setError] = useState('')
  const [at, setAt] = useState(0)
  useEffect(() => {
    let live = true
    loadTable(file.url, file.name).then((s) => live && setSheets(s)).catch((e: Error) => live && setError(e.message || 'This file could not be loaded.'))
    return () => { live = false }
  }, [file.url, file.name])
  if (error) return <div className="page-note">{error}</div>
  if (!sheets) return <div className="page-note"><span className="spinner" /></div>
  const sheet = sheets[Math.min(at, sheets.length - 1)]
  if (!sheet || !sheet.rows.length) return <div className="page-note">This sheet is empty.</div>
  const width = sheet.rows[0]!.length
  return (
    <div className="table-view">
      <div className="table-scroll scroll selectable">
        <table className="sheet">
          <thead><tr><th className="sheet-corner" />{Array.from({ length: width }, (_, i) => <th key={i}>{columnName(i)}</th>)}</tr></thead>
          <tbody>
            {sheet.rows.map((row, r) => (
              <tr key={r}><th>{r + 1}</th>{row.map((cell, c) => <td key={c} className={/^-?[\d.,]+%?$/.test(cell) ? 'num' : undefined}>{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {(sheets.length > 1 || sheet.cut) && (
        <div className="sheet-tabs">
          {sheets.length > 1 && sheets.map((s, i) => (
            <button key={i} className={i === at ? 'on' : undefined} onClick={() => setAt(i)}>{s.name}</button>
          ))}
          {sheet.cut && <span className="sheet-cut">Showing the first {sheet.rows.length} rows. Open in the browser or Excel for the rest.</span>}
        </div>
      )}
    </div>
  )
}

function PageBody({ file, onTitle }: { file: FileRef; onTitle?: (title: string) => void }) {
  const ext = extOf(file.name)
  const kind = fileKind(file.name, file.mime)
  const framed = ext === 'html' || ext === 'htm'
  const doc = isPageDoc(file.name) || isPageApp(file.name)
  const media = doc || kind === 'pdf' || kind === 'video' || kind === 'audio' || isTable(file.name)
  const [text, setText] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (framed || media) return
    let live = true
    fetch(file.url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => live && setText(t.length > 400_000 ? `${t.slice(0, 400_000)}\n\n… (cut for display)` : t))
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [file.url, framed, media])
  if (isPageApp(file.name)) return <AppFrame file={file} />
  if (doc) return <PageDocView url={file.url} onTitle={onTitle} />
  // Bot-made pages run with scripts but without access to the app's origin, storage or token.
  if (framed) return <iframe className="page-frame" src={file.url} title={file.name} sandbox="allow-scripts" referrerPolicy="no-referrer" />
  if (kind === 'pdf') return <iframe className="page-frame pdf" src={file.url} title={file.name} referrerPolicy="no-referrer" />
  if (kind === 'video') return <div className="page-media"><video src={file.url} controls autoPlay playsInline /></div>
  if (kind === 'audio') return <div className="page-media audio"><Music size={40} strokeWidth={1.4} /><audio src={file.url} controls autoPlay /></div>
  if (isTable(file.name)) return <TableBody file={file} />
  if (failed) return <div className="page-note">This file could not be loaded. It may have been moved or deleted.</div>
  if (text === null) return <div className="page-note"><span className="spinner" /></div>
  if (ext === 'md') return <div className="page-doc scroll"><Markdown text={text} /></div>
  if (ext === 'json') {
    let pretty = text
    try { pretty = JSON.stringify(JSON.parse(text), null, 2) } catch { /* show as sent */ }
    return <pre className="page-doc page-plain scroll selectable">{pretty}</pre>
  }
  return <pre className="page-doc page-plain scroll selectable">{text}</pre>
}

/** Pages and documents open over the chat: full screen on a phone, a wide sheet on desktop. */
export function PageViewer() {
  const [file, setFile] = useState<FileRef | null>(null)
  const [barTitle, setBarTitle] = useState('')
  useEffect(() => setBarTitle(''), [file])
  const reduce = useReducedMotion()
  const doc = file ? isPageDoc(file.name) : false
  usePhoneBackDismiss(Boolean(file), () => setFile(null))
  useEffect(() => {
    const on = (e: Event) => setFile((e as CustomEvent<FileRef>).detail)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setFile(null)
    window.addEventListener('groove:page', on)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('groove:page', on)
      window.removeEventListener('keydown', key)
    }
  }, [])
  return (
    <AnimatePresence>
      {file && (
        <motion.div className="page-scrim" onClick={() => setFile(null)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }}>
          <motion.section
            className="page-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={file.name}
            onClick={(e) => e.stopPropagation()}
            initial={reduce ? false : { y: 24, opacity: 0.6 }}
            animate={{ y: 0, opacity: 1 }}
            exit={reduce ? { opacity: 0 } : { y: 24, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <header className={`page-bar${doc ? ' doc' : ''}`}>
              <span className={`page-title${doc && !barTitle ? ' hidden' : ''}`}>{doc ? barTitle : isPageApp(file.name) ? pageFileTitle(file.name) : file.name}</span>
              <button className="icon-btn ghost" onClick={() => downloadFile(file)} aria-label="Download">
                <Download size={17} />
              </button>
              <button className="icon-btn ghost" onClick={() => window.open(isPageApp(file.name) ? pageViewUrl(file.url) : file.url, '_blank', 'noopener')} aria-label="Open in browser">
                <ExternalLink size={17} />
              </button>
              <button className="icon-btn ghost" onClick={() => setFile(null)} aria-label="Close" autoFocus>
                <X size={18} />
              </button>
            </header>
            <PageBody key={file.url} file={file} onTitle={setBarTitle} />
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
