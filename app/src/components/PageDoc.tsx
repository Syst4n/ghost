/**
 * A bot's page drawn from its `.page.json` (lib/page.ts), in the look of Grok Bot's pages: a big title, a lead
 * paragraph, section headings, number tiles, bar rows, tables that scroll sideways, callouts. The page reloads
 * itself every few seconds while it is open, so a change the bot makes shows up without closing it.
 * iPhone twin: mobile/src/components/PageDoc.tsx.
 */
import { useEffect, useRef, useState } from 'react'
import { barFill, columnAlign, parsePage, LIGHT_TONE_COLOR, TONE_COLOR, type PageBlock, type PageDoc } from '../lib/page'
import { Markdown } from './Markdown'
import { hub } from '../lib/hub'
import { cardImage } from '../lib/cards'
import { openExternal } from '../lib/open'

/** Loads the page and keeps it current. `error` is set when the file is gone or isn't a page. */
export function usePage(url: string, everyMs = 5000) {
  const [page, setPage] = useState<PageDoc | null>(null)
  const [error, setError] = useState('')
  const last = useRef('')
  useEffect(() => {
    let live = true
    const load = async () => {
      if (document.visibilityState !== 'visible' && last.current) return
      try {
        const r = await fetch(url, { cache: 'no-store' })
        if (!r.ok) throw new Error(String(r.status))
        const text = await r.text()
        if (!live || text === last.current) return
        last.current = text
        const doc = parsePage(text)
        if (doc) { setPage(doc); setError('') } else if (!page) setError('This page could not be read.')
      } catch {
        if (live && !last.current) setError('This page could not be loaded. It may have been moved or deleted.')
      }
    }
    void load()
    const t = window.setInterval(() => void load(), everyMs)
    return () => { live = false; window.clearInterval(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, everyMs])
  return { page, error }
}

export function PageDocView({ url, onTitle }: { url: string; onTitle?: (title: string) => void }) {
  const { page, error } = usePage(url)
  const titleRef = useRef<HTMLHeadingElement>(null)
  // The title moves into the sheet's header once the big one has scrolled away, like Grok's pages.
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const h = titleRef.current
    if (!h || !page) return
    onTitle?.(e.currentTarget.scrollTop > h.offsetTop + h.offsetHeight - 8 ? page.title : '')
  }
  if (error) return <div className="page-note">{error}</div>
  if (!page) return <div className="page-note"><span className="spinner" /></div>
  return (
    <div className="pdoc scroll selectable" onScroll={onScroll}>
      <div className="pdoc-inner">
        <h1 className="pdoc-title" ref={titleRef}>{page.title}</h1>
        {page.intro && <div className="pdoc-intro"><Markdown text={page.intro} /></div>}
        {page.blocks.map((b, i) => <Block key={i} block={b} />)}
        {page.updated && <p className="pdoc-updated">Updated {page.updated}</p>}
      </div>
    </div>
  )
}

/** The top of the page, small, for the chat card's preview. */
export function PagePreview({ page }: { page: PageDoc }) {
  const stats = page.blocks.find((b) => b.type === 'stats')
  return (
    <div className="pdoc-preview">
      <div className="pdoc-preview-title">{page.title}</div>
      {page.intro && <div className="pdoc-preview-intro">{page.intro}</div>}
      {stats && stats.type === 'stats' && (
        <div className="pdoc-stats">{stats.items.slice(0, 4).map((s, i) => (
          <div key={i} className="pdoc-stat"><div className="pdoc-stat-value">{s.value}</div><div className="pdoc-stat-label">{s.label}</div></div>
        ))}</div>
      )}
    </div>
  )
}

function Block({ block: b }: { block: PageBlock }) {
  switch (b.type) {
    case 'heading': return <h2 className="pdoc-h2">{b.text}</h2>
    case 'text': return <div className="pdoc-text"><Markdown text={b.text} /></div>
    case 'stats':
      return (
        <div className="pdoc-stats">
          {b.items.map((s, i) => (
            <div key={i} className="pdoc-stat">
              <div className="pdoc-stat-value" style={s.tone && s.tone !== 'default' ? { color: `light-dark(${LIGHT_TONE_COLOR[s.tone]}, ${TONE_COLOR[s.tone]})` } : undefined}>{s.value}</div>
              <div className="pdoc-stat-label">{s.label}</div>
              {s.note && <div className="pdoc-stat-note">{s.note}</div>}
            </div>
          ))}
        </div>
      )
    case 'bars':
      return (
        <div className="pdoc-box">
          {b.title && <div className="pdoc-box-title">{b.title}</div>}
          {b.items.map((it, i) => (
            <div key={i} className="pdoc-bar">
              <span className="pdoc-bar-label" title={it.label}>{it.label}</span>
              <span className="pdoc-bar-track"><span className="pdoc-bar-fill" style={{ width: `${barFill(it, b.items) * 100}%`, background: TONE_COLOR[it.tone ?? 'default'] }} /></span>
              <span className="pdoc-bar-value">
                {it.note ? <><span>{it.note}</span><small>{it.display ?? it.value.toLocaleString()}</small></> : (it.display ?? it.value.toLocaleString())}
              </span>
            </div>
          ))}
        </div>
      )
    case 'table':
      return (
        <>
          {b.title && <div className="pdoc-box-title">{b.title}</div>}
          <div className="pdoc-table-wrap">
            <table className="pdoc-table">
              {b.columns.length > 0 && <thead><tr>{b.columns.map((c, i) => <th key={i} style={{ textAlign: columnAlign(b, i) }}>{c}</th>)}</tr></thead>}
              <tbody>{b.rows.map((r, ri) => <tr key={ri}>{r.map((cell, ci) => <td key={ci} style={{ textAlign: columnAlign(b, ci) }}>{cell}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </>
      )
    case 'callout':
      return (
        <div className="pdoc-callout" style={{ borderColor: TONE_COLOR[b.tone ?? 'info'] }}>
          {b.title && <strong>{b.title}</strong>}
          <Markdown text={b.text} />
        </div>
      )
    case 'list':
      return b.ordered
        ? <ol className="pdoc-list">{b.items.map((t, i) => <li key={i}><Markdown text={t} /></li>)}</ol>
        : <ul className="pdoc-list">{b.items.map((t, i) => <li key={i}><Markdown text={t} /></li>)}</ul>
    case 'checklist':
      return (
        <ul className="pdoc-check">
          {b.items.map((t, i) => <li key={i} className={t.done ? 'done' : undefined}><span className="pdoc-tick" aria-hidden="true">{t.done ? '✓' : ''}</span>{t.text}</li>)}
        </ul>
      )
    case 'links':
      return (
        <div className="pdoc-links">
          {b.items.map((l, i) => (
            <a key={i} href={l.url} target="_blank" rel="noopener noreferrer" className="pdoc-link" onClick={(e) => { e.preventDefault(); void openExternal(l.url) }}>
              <span>{l.label}</span>{l.note && <small>{l.note}</small>}
            </a>
          ))}
        </div>
      )
    case 'image':
      return <figure className="pdoc-figure"><img src={pic(b.url)} alt={b.caption ?? ''} loading="lazy" />{b.caption && <figcaption>{b.caption}</figcaption>}</figure>
    case 'divider': return <hr className="pdoc-hr" />
  }
}

/** Web pictures go through the hub's picture proxy, like the cards' photos (sites that refuse hotlinking still show). */
const pic = (url: string) => (hub.demo ? url : cardImage(url, (p) => hub.media(p), (p) => hub.localFile(p)) ?? url)
