/**
 * Groove's page kit: the ready-made parts a bot builds a page from, the way Grok Bot's pages work (studied from the
 * "Page features showcase" Owner shared, 22 Nov 2026). A page is one small React file that puts these parts together
 * (Page, Section, Text, Callout, Metrics, Bars, Table, Pie, Steps, Rows, calendars, Diagram, controls...) with its data
 * inside; the kit owns the design, so every page looks the same, reads well on a phone and needs no styling.
 * Same part names and options as Grok's, so a page written for one reads in the other. Our own code throughout.
 *
 * Parts are also given to the page as globals (no import needed), and can be imported from "@groove/page".
 */
import * as React from 'react'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { AlertTriangle, Check, CheckCircle2, Copy, Info, Link2, Minus, Plus, XCircle, ArrowUpRight } from 'lucide-react'

// ------------------------------------------------------------------------------------------------ theme

export const theme = {
  bg: { page: 'var(--gk-bg)', panel: 'var(--gk-panel)', subtle: '#1d1d1f', hover: '#161618' },
  line: '#262628',
  text: { primary: '#f5f5f5', secondary: '#a1a1a6', tertiary: '#6e6e73' },
  tone: {
    accent: '#3b9dff', success: '#34d27b', warning: '#ffad33', danger: '#ff5f57', neutral: '#a1a1a6',
  },
  toneBg: {
    accent: '#0b2440', success: '#0a2a19', warning: '#33240b', danger: '#3a1210', neutral: '#1d1d1f',
    info: '#0b2440',
  },
  dataviz: {
    categorical: ['#1a8cff', '#ff9f0a', '#1fbfa5', '#bf5af2', '#ff5f57'],
    dim: '#0e3f78',
    other: '#7c7c80',
    ramp: ['#0c3768', '#0f57a8', '#1a7ff0', '#4aa3ff', '#8cc6ff'],
    empty: '#1c1c1e',
  },
  font: {
    family: '"Figtree", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
    mono: 'ui-monospace, "SF Mono", "Cascadia Code", Menlo, Consolas, monospace',
    label: { fontSize: 13, letterSpacing: 0 },
  },
}
export type Theme = typeof theme
export const useGrokTheme = () => theme
export const useTheme = useGrokTheme

type Tone = 'info' | 'accent' | 'success' | 'warning' | 'danger' | 'neutral'
const toneColor = (t?: string) => (t === 'info' ? theme.tone.accent : (theme.tone as Record<string, string>)[t ?? ''] ?? undefined)
const toneBg = (t?: string) => (theme.toneBg as Record<string, string>)[t ?? 'neutral'] ?? theme.toneBg.neutral

// ------------------------------------------------------------------------------------------------ styles

const CSS = `
:root{--gk-bg:#0b0b0c;--gk-panel:transparent}
html,body{background:var(--gk-bg)}
.gk-page{box-sizing:border-box;margin:0 auto;padding:32px 32px 72px;color:${theme.text.primary};font-family:${theme.font.family};font-size:16px;line-height:1.5;-webkit-font-smoothing:antialiased}
.gk-page *,.gk-page *::before,.gk-page *::after{box-sizing:border-box}
.gk-page.column{max-width:780px}.gk-page.wide{max-width:1180px}
.gk-h1{margin:0;font-size:30px;line-height:1.2;font-weight:600;letter-spacing:-.01em}
.gk-summary{margin:12px 0 0;font-size:16px;line-height:1.55;color:${theme.text.primary}}
.gk-body{display:flex;flex-direction:column;gap:0;margin-top:28px}
.gk-section{display:flex;flex-direction:column;gap:16px;margin-top:52px;scroll-margin-top:16px}
.gk-section.d1{margin-top:32px;gap:14px}
.gk-body>.gk-section:first-child,.gk-body>.gk-toc+.gk-section{margin-top:44px}
.gk-body>.gk-section:first-child{margin-top:8px}
.gk-body>:not(.gk-section):not(:first-child){margin-top:28px}
.gk-h2{margin:0;font-size:24px;line-height:1.25;font-weight:600;letter-spacing:-.01em}
.gk-h3{margin:0;font-size:20px;line-height:1.3;font-weight:500}
.gk-h4{margin:0;font-size:16px;line-height:1.35;font-weight:600}
.gk-caption{margin:0;font-size:14px;color:${theme.text.tertiary}}
.gk-text{margin:0;font-size:16px;line-height:1.55}
.gk-text.secondary{color:${theme.text.secondary}}
.gk-box{border:1px solid ${theme.line};border-radius:16px;background:var(--gk-panel);padding:20px}
.gk-toc{border:1px solid ${theme.line};border-radius:12px;padding:14px 16px;font-size:14px}
.gk-toc-title{font-size:12px;color:${theme.text.secondary};margin-bottom:4px}
.gk-toc a{display:block;padding:2px 0;color:${theme.text.secondary};text-decoration:none}
.gk-toc a:hover,.gk-toc a.on{color:${theme.text.primary}}
.gk-toc button{all:unset;cursor:pointer;color:${theme.text.secondary};padding:2px 0}
.gk-callout{display:flex;gap:10px;border-radius:12px;padding:12px 16px;font-size:16px;line-height:1.5}
.gk-callout svg{flex:none;margin-top:3px}
.gk-callout-lead{font-weight:500}
.gk-quote{margin:0;border-left:3px solid #3a3a3c;padding:2px 0 2px 16px}
.gk-quote p{margin:0}
.gk-quote cite{display:block;margin-top:6px;font-style:normal;font-size:14px;color:${theme.text.primary}}
.gk-ul,.gk-ol{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
.gk-ul .gk-ul,.gk-ol .gk-ol{margin-top:6px;padding-left:24px}
.gk-li{display:flex;gap:10px;align-items:baseline}
.gk-li-mark{flex:none;min-width:14px;color:${theme.text.tertiary};text-align:right;font-variant-numeric:tabular-nums}
.gk-dot{width:5px;height:5px;border-radius:5px;background:${theme.text.tertiary};display:inline-block;transform:translateY(-3px)}
.gk-pm{flex:none;width:16px;height:16px;border-radius:4px;display:inline-grid;place-items:center;transform:translateY(3px)}
.gk-ul.marked{gap:8px;font-size:15px}
.gk-grid{display:grid;gap:16px}
.gk-procon h4{margin:0 0 10px;font-size:16px;font-weight:600}
.gk-steps{display:flex;flex-direction:column}
.gk-step{display:grid;grid-template-columns:28px 1fr;column-gap:12px;position:relative;padding-bottom:18px}
.gk-step:last-child{padding-bottom:0}
.gk-step-n{width:22px;height:22px;border-radius:22px;border:1px solid #48484a;display:grid;place-items:center;font-size:12px;font-weight:600;background:var(--gk-bg);position:relative;z-index:1}
.gk-step-line{position:absolute;left:11px;top:24px;bottom:2px;width:1px;background:#3a3a3c}
.gk-step-title{font-weight:600;font-size:16px;line-height:22px}
.gk-step-detail{font-size:14px;color:${theme.text.secondary}}
.gk-check{display:flex;flex-direction:column;gap:12px;margin:0;padding:0;list-style:none}
.gk-check li{display:flex;align-items:center;gap:12px}
.gk-box-tick{flex:none;width:16px;height:16px;border-radius:4px;border:1.5px solid #5a5a5e;display:grid;place-items:center}
.gk-box-tick.on{background:#a1a1a6;border-color:#a1a1a6;color:#0b0b0c}
.gk-check .done .gk-check-text{color:${theme.text.secondary};text-decoration:line-through}
.gk-check-text{flex:1;min-width:0}
.gk-meta{flex:none;margin-left:auto;font-size:14px;color:${theme.text.secondary};text-align:right}
.gk-rows{display:flex;flex-direction:column}
.gk-row{display:grid;grid-template-columns:auto 1fr auto;gap:4px 24px;align-items:baseline;border-top:1px solid ${theme.line};padding:12px 0}
.gk-row.nolead{grid-template-columns:1fr auto}
.gk-row-lead{color:${theme.text.secondary};min-width:60px;font-variant-numeric:tabular-nums}
.gk-row-detail{font-size:14px;color:${theme.text.secondary};margin-top:2px}
.gk-row-meta{font-size:14px;color:${theme.text.secondary};text-align:right;font-variant-numeric:tabular-nums}
.gk-props{display:flex;flex-direction:column}
.gk-prop{display:grid;grid-template-columns:minmax(110px,170px) 1fr;gap:16px;padding:12px 0;font-size:14px;border-bottom:1px solid ${theme.line}}
.gk-prop:last-child{border-bottom:0}
.gk-prop dt{color:${theme.text.secondary};margin:0}.gk-prop dd{margin:0}
.gk-pill{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:2px 9px 2px 8px;font-size:12px;font-weight:500;line-height:18px}
.gk-pill i{width:6px;height:6px;border-radius:6px;background:currentColor;display:inline-block}
.gk-metrics{display:grid;grid-template-columns:repeat(var(--gk-mcols,4),minmax(0,1fr));gap:24px 28px}
.gk-metric-value{font-size:24px;line-height:1.2;font-weight:500;font-variant-numeric:tabular-nums}
.gk-metric-label{margin-top:8px;font-size:14px}
.gk-metric-detail{font-size:14px;color:${theme.text.secondary}}
.gk-table-wrap{overflow-x:auto;border:1px solid ${theme.line};border-radius:12px}
.gk-table{width:100%;border-collapse:collapse;font-size:15px;font-variant-numeric:tabular-nums}
.gk-table th,.gk-table td{padding:10px 12px;border-bottom:1px solid ${theme.line};white-space:nowrap}
.gk-table th+th,.gk-table td+td{border-left:1px solid ${theme.line}}
.gk-table th{font-size:14px;font-weight:500}
.gk-table tbody tr:last-child td{border-bottom:0}
.gk-seg{display:flex;flex-wrap:wrap;gap:16px;font-size:13px}
.gk-seg button{all:unset;cursor:pointer;color:${theme.text.secondary};padding:2px 0;border-bottom:1.5px solid transparent}
.gk-seg button.on{color:${theme.text.primary};border-bottom-color:${theme.text.primary}}
.gk-seg button small{color:${theme.text.tertiary};font-size:12px;margin-left:5px}
.gk-bars{display:grid;grid-template-columns:minmax(80px,max-content) 1fr auto;gap:10px 20px;align-items:center;font-size:13px}
.gk-bar-label{color:${theme.text.secondary};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:220px}
.gk-bar-label.em{color:${theme.text.primary}}
.gk-track{height:6px;border-radius:6px;background:#1c1c1e;overflow:hidden}
.gk-fill{height:100%;border-radius:6px}
.gk-bar-value{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.gk-bar-value small{color:${theme.text.tertiary};font-size:12px}
.gk-legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12px;color:${theme.text.secondary};margin-bottom:12px}
.gk-legend span{display:inline-flex;align-items:center;gap:6px}
.gk-svg text{font-family:${theme.font.family}}
.gk-pie{display:flex;flex-wrap:wrap;align-items:center;gap:28px}
.gk-pie-legend{display:flex;flex-direction:column;gap:6px;font-size:14px}
.gk-pie-legend span{display:inline-flex;align-items:center;gap:8px}
.gk-cal{display:grid;font-size:12px}
.gk-code{position:relative;border:1px solid ${theme.line};border-radius:12px;overflow:auto;padding:14px 16px;font-family:${theme.font.mono};font-size:13px;line-height:1.55;white-space:pre-wrap;word-break:break-word;margin:0}
.gk-copy{all:unset;cursor:pointer;position:absolute;top:8px;right:8px;width:28px;height:28px;border-radius:8px;display:grid;place-items:center;color:${theme.text.secondary};background:#1c1c1e}
.gk-eq{display:flex;align-items:center;justify-content:center;gap:6px;position:relative;padding:12px 0;font-size:16px}
.gk-eq-label{position:absolute;right:0;color:${theme.text.secondary};font-size:14px}
.gk-frac{display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;margin:0 2px}
.gk-frac>span:first-child{border-bottom:1px solid ${theme.text.primary};padding:0 4px 2px}
.gk-frac>span:last-child{padding:2px 4px 0}
.gk-hr{border:0;border-top:1px solid ${theme.line};margin:8px 0;width:100%}
.gk-controls{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end}
.gk-field{display:flex;flex-direction:column;gap:6px;font-size:12px;color:${theme.text.secondary}}
.gk-input{all:unset;box-sizing:border-box;min-width:180px;height:34px;padding:0 10px;border-radius:8px;background:#1c1c1e;color:${theme.text.primary};font-size:14px}
.gk-select{appearance:none;-webkit-appearance:none;height:34px;padding:0 28px 0 10px;border-radius:8px;border:0;background:#1c1c1e url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%23a1a1a6' fill='none' stroke-width='1.5'/%3E%3C/svg%3E") no-repeat right 10px center;color:${theme.text.primary};font:inherit;font-size:14px}
.gk-toggle{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:8px;font-size:14px;color:${theme.text.primary};height:34px}
.gk-switch{width:32px;height:18px;border-radius:18px;background:#3a3a3c;position:relative;transition:background .15s}
.gk-switch::after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:14px;background:#fff;transition:transform .15s}
.gk-toggle.on .gk-switch{background:#f5f5f5}.gk-toggle.on .gk-switch::after{transform:translateX(14px);background:#0b0b0c}
.gk-btn{all:unset;cursor:pointer;height:32px;padding:0 14px;border-radius:999px;font-size:14px;font-weight:500;display:inline-flex;align-items:center;background:#1c1c1e;color:${theme.text.primary}}
.gk-btn.primary{background:#f5f5f5;color:#0b0b0c}
.gk-checkbox{display:flex;align-items:center;gap:10px;font-size:14px}
.gk-links{border:1px solid ${theme.line};border-radius:16px;overflow:hidden}
.gk-link{display:flex;align-items:center;gap:12px;padding:12px 16px;color:inherit;text-decoration:none;border-top:1px solid ${theme.line}}
.gk-link:first-child{border-top:0}.gk-link:hover{background:${theme.bg.hover}}
.gk-link-icon{width:28px;height:28px;border-radius:8px;background:#1c1c1e;display:grid;place-items:center;color:${theme.text.secondary};flex:none}
.gk-link-site{font-size:12px;color:${theme.text.secondary}}
.gk-avatar{display:inline-grid;place-items:center;border-radius:999px;color:#fff;font-weight:600;flex:none}
.gk-stack{display:flex;align-items:center;gap:10px}
.gk-stack-faces{display:flex}.gk-stack-faces>*+*{margin-left:-6px}
.gk-stack-faces .gk-avatar{box-shadow:0 0 0 2px var(--gk-bg)}
.gk-cards>.gk-section{border:1px solid ${theme.line};border-radius:16px;padding:20px;margin-top:0!important}
.gk-cards .gk-box{border:0;padding:0;border-radius:0}
.gk-cards .gk-h2,.gk-cards .gk-h3{font-size:16px;font-weight:600}
.gk-plain>.gk-section{margin-top:0!important}
.gk-plain .gk-h2,.gk-plain .gk-h3{font-size:16px;font-weight:600}
.gk-dayrow{border-top:1px solid ${theme.line}}
.gk-ev{position:absolute;border-radius:8px;padding:4px 10px 4px 12px;font-size:12px;overflow:hidden;color:#5aa9ff;background:#0c2440}
.gk-ev::before{content:'';position:absolute;left:4px;top:5px;bottom:5px;width:3px;border-radius:3px;background:#1a8cff}
.gk-ev.sel{background:#1a8cff;color:#fff}.gk-ev.sel::before{background:rgba(255,255,255,.6)}
.gk-ev.free{background:transparent;border:1px dashed #3a3a3c;color:${theme.text.primary}}.gk-ev.free::before{display:none}
.gk-month{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border-left:1px solid ${theme.line};border-top:1px solid ${theme.line}}
.gk-month>div{border-right:1px solid ${theme.line};border-bottom:1px solid ${theme.line};min-height:64px;padding:8px 6px;font-size:13px;min-width:0}
.gk-chip{display:block;margin-top:4px;padding:1px 6px 1px 8px;border-radius:5px;background:#0c2440;color:#5aa9ff;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-left:2px solid #1a8cff}
.gk-today{display:inline-grid;place-items:center;min-width:22px;height:22px;border-radius:22px;background:#ff3b30;color:#fff;padding:0 4px}
.gk-scroll-x{overflow-x:auto}
.gk-song{display:flex;flex-direction:column;align-items:center;text-align:center;gap:6px}
.gk-song-cover{flex:none;width:min(300px,72%);aspect-ratio:1;height:auto;border-radius:18px;object-fit:cover;background:#1c1c1e;box-shadow:0 18px 50px rgba(0,0,0,.45);margin-bottom:18px}
.gk-song-title{font-size:30px;font-weight:800;line-height:1.2;letter-spacing:-.01em}
.gk-song-by{font-size:18px;font-weight:600;color:${theme.text.secondary}}
.gk-song-meta{margin-top:2px;font-size:15px;color:${theme.text.tertiary}}
/* lyrics themed by the artwork: the page takes the cover's colors, the h1 gives way to the centered header */
html.gk-themed,html.gk-themed body{background:var(--gk-art-bg)!important;background-attachment:fixed!important;min-height:100%}
html.gk-has-song .gk-page>.gk-h1,html.gk-has-song .gk-page>.gk-summary{display:none}
.gk-song-links{display:flex;gap:10px;margin-top:14px;flex-wrap:wrap;justify-content:center}
.gk-song-links a{font-size:14px;font-weight:600;padding:7px 14px;border-radius:999px;background:rgba(255,255,255,.12);color:inherit;text-decoration:none}
html.gk-themed .gk-page{color:var(--gk-art-fg)}
html.gk-themed .gk-song-by,html.gk-themed .gk-line-tr{color:var(--gk-art-fg2)}
html.gk-themed .gk-song-meta,html.gk-themed .gk-verse-label,html.gk-themed .gk-line-note{color:var(--gk-art-fg3)}
html.gk-themed .gk-verse.chorus{border-left-color:var(--gk-art-fg3)}
html.gk-themed .gk-line{font-weight:700}
.gk-lyrics{display:flex;flex-direction:column;gap:32px}
.gk-verse-label{font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:${theme.text.tertiary};margin-bottom:10px}
.gk-verse.chorus{border-left:3px solid #3a3a3c;padding-left:16px}
.gk-line{margin:0;font-size:19px;line-height:1.5;unicode-bidi:plaintext}
.gk-line+.gk-line{margin-top:6px}
.gk-line-tr{display:block;font-size:15px;line-height:1.45;color:${theme.text.secondary};margin-top:2px;unicode-bidi:plaintext}
.gk-line-note{display:block;font-size:13px;color:${theme.text.tertiary};margin-top:2px}
.gk-lyrics.side .gk-line{display:grid;grid-template-columns:1fr 1fr;gap:20px}
.gk-lyrics.side .gk-line-tr{margin-top:0;font-size:17px}
.gk-lyrics.side .gk-line-note{grid-column:1/-1;margin:-2px 0 6px}
@media (max-width:640px){
  .gk-page{padding:20px 18px 56px}
  .gk-h1{font-size:28px}.gk-h2{font-size:22px}.gk-h3{font-size:19px}
  .gk-section{margin-top:44px}
  .gk-metrics{--gk-mcols:2!important}
  .gk-grid{grid-template-columns:1fr!important}
  .gk-bars{grid-template-columns:minmax(64px,34%) 1fr auto;gap:8px 12px}
  .gk-bar-value{display:flex;flex-direction:column;align-items:flex-end}
  .gk-bar-value .sep{display:none}
  .gk-row{grid-template-columns:auto 1fr;}
  .gk-row .gk-row-meta{grid-column:2;text-align:left}
  .gk-prop{grid-template-columns:110px 1fr}
  .gk-box{padding:16px}
  .gk-month>div{min-height:52px;padding:6px 4px}
  .gk-song-cover{width:min(260px,78%)}
  .gk-song-title{font-size:26px}
  .gk-line{font-size:18px}
  .gk-lyrics.side .gk-line{grid-template-columns:1fr;gap:2px}
  .gk-lyrics.side .gk-line-tr{font-size:15px}
}
`

let styled = false
function useStyles() {
  if (!styled && typeof document !== 'undefined') {
    styled = true
    const s = document.createElement('style')
    s.setAttribute('data-gk', '')
    s.textContent = CSS
    document.head.appendChild(s)
  }
}

const Depth = createContext(0)
const PageTitle = createContext('')
const cx = (...a: (string | false | undefined | null)[]) => a.filter(Boolean).join(' ')
const fmtNum = (n: number) => (Math.abs(n) >= 1000 ? n.toLocaleString('en-US') : String(Math.round(n * 100) / 100))
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null)
  const [w, setW] = useState(640)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e!.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref as React.RefObject<T>, w]
}

// ------------------------------------------------------------------------------------------------ page structure

export function Page({ title, summary, width = 'column', children }: { title: string; summary?: ReactNode; width?: 'column' | 'wide'; children?: ReactNode }) {
  useStyles()
  useEffect(() => { if (title) document.title = title }, [title])
  return (
    <article className={cx('gk-page', width === 'wide' ? 'wide' : 'column')}>
      <h1 className="gk-h1">{title}</h1>
      {summary ? <p className="gk-summary">{summary}</p> : null}
      <PageTitle.Provider value={title ?? ''}><div className="gk-body">{children}</div></PageTitle.Provider>
    </article>
  )
}

export function Section({ heading, id, caption, children }: { heading?: string; id?: string; caption?: ReactNode; children?: ReactNode }) {
  const depth = useContext(Depth)
  const H = depth === 0 ? 'h2' : depth === 1 ? 'h3' : 'h4'
  return (
    <Depth.Provider value={depth + 1}>
      <section className={cx('gk-section', depth > 0 && 'd1')} id={id ?? (heading ? slug(heading) : undefined)}>
        {heading ? <H className={depth === 0 ? 'gk-h2' : depth === 1 ? 'gk-h3' : 'gk-h4'}>{heading}</H> : null}
        {children}
        {caption ? <p className="gk-caption">{caption}</p> : null}
      </section>
    </Depth.Provider>
  )
}

export function TableOfContents({ items, title = 'On this page', limit = 12 }: { items: { label: string; id: string; depth?: number }[]; title?: string; limit?: number }) {
  const [all, setAll] = useState(items.length <= limit + 2)
  const [on, setOn] = useState(items[0]?.id)
  useEffect(() => {
    const els = items.map((i) => document.getElementById(i.id)).filter(Boolean) as HTMLElement[]
    if (!els.length || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((es) => { const v = es.filter((e) => e.isIntersecting)[0]; if (v) setOn(v.target.id) }, { rootMargin: '0px 0px -70% 0px' })
    els.forEach((e) => io.observe(e))
    return () => io.disconnect()
  }, [items])
  const shown = all ? items : items.slice(0, limit)
  return (
    <nav className="gk-toc" aria-label={title}>
      <div className="gk-toc-title">{title}</div>
      {shown.map((i) => (
        <a key={i.id} href={`#${i.id}`} className={on === i.id ? 'on' : undefined} style={{ paddingLeft: (i.depth ?? 0) * 14 }}
          onClick={(e) => { e.preventDefault(); document.getElementById(i.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>{i.label}</a>
      ))}
      {!all && <button type="button" onClick={() => setAll(true)}>Show all {items.length}</button>}
    </nav>
  )
}

export function Text({ children, tone, size }: { children?: ReactNode; tone?: 'secondary' | 'tertiary' | Tone; size?: 'small' }) {
  const color = tone === 'secondary' ? theme.text.secondary : tone === 'tertiary' ? theme.text.tertiary : toneColor(tone)
  return <p className="gk-text" style={{ color, fontSize: size === 'small' ? 14 : undefined }}>{children}</p>
}

const CALLOUT_ICON = { info: Info, accent: Info, success: CheckCircle2, warning: AlertTriangle, danger: XCircle, neutral: Info }
export function Callout({ tone = 'neutral', lead, title, children }: { tone?: Tone; lead?: ReactNode; title?: ReactNode; children?: ReactNode }) {
  const Icon = CALLOUT_ICON[tone] ?? Info
  const c = tone === 'neutral' ? theme.text.primary : toneColor(tone)
  return (
    <aside className="gk-callout" style={{ background: tone === 'neutral' ? 'transparent' : toneBg(tone === 'info' ? 'accent' : tone), color: c, border: tone === 'neutral' ? `1px solid ${theme.line}` : undefined }}>
      <Icon size={16} strokeWidth={2} />
      <div>{lead ?? title ? <div className="gk-callout-lead">{lead ?? title}</div> : null}<div>{children}</div></div>
    </aside>
  )
}

export function Quote({ cite, children }: { cite?: ReactNode; children?: ReactNode }) {
  return <blockquote className="gk-quote"><p>{children}</p>{cite ? <cite>{cite}</cite> : null}</blockquote>
}

type ListItem = string | ReactNode | { text: ReactNode; items?: ListItem[] }
const isNested = (i: ListItem): i is { text: ReactNode; items?: ListItem[] } => !!i && typeof i === 'object' && 'text' in (i as object)
function PlusMinus({ kind }: { kind: 'pro' | 'con' }) {
  const pro = kind === 'pro'
  return <span className="gk-pm" style={{ background: pro ? '#0f3320' : '#3d1513', color: pro ? theme.tone.success : theme.tone.danger }}>{pro ? <Plus size={11} strokeWidth={3} /> : <Minus size={11} strokeWidth={3} />}</span>
}
export function BulletList({ items, marker }: { items: ListItem[]; marker?: 'pro' | 'con' | 'bullet' }) {
  return (
    <ul className={cx('gk-ul', marker && marker !== 'bullet' && 'marked')}>
      {items.map((it, i) => (
        <li key={i}>
          <div className="gk-li">
            {marker === 'pro' || marker === 'con' ? <PlusMinus kind={marker} /> : <span className="gk-li-mark"><i className="gk-dot" /></span>}
            <span>{isNested(it) ? it.text : (it as ReactNode)}</span>
          </div>
          {isNested(it) && it.items?.length ? <div style={{ paddingLeft: 24, marginTop: 6 }}><BulletList items={it.items} marker={marker} /></div> : null}
        </li>
      ))}
    </ul>
  )
}
export function NumberedList({ items, level = 0 }: { items: ListItem[]; level?: number }) {
  const mark = (i: number) => (level % 2 === 0 ? `${i + 1}.` : `${String.fromCharCode(97 + (i % 26))}.`)
  return (
    <ol className="gk-ol">
      {items.map((it, i) => (
        <li key={i}>
          <div className="gk-li"><span className="gk-li-mark">{mark(i)}</span><span>{isNested(it) ? it.text : (it as ReactNode)}</span></div>
          {isNested(it) && it.items?.length ? <div style={{ paddingLeft: 24, marginTop: 6 }}><NumberedList items={it.items} level={level + 1} /></div> : null}
        </li>
      ))}
    </ol>
  )
}

export function ProsCons({ pros, cons, prosHeading = 'Pros', consHeading = 'Cons' }: { pros: ReactNode[]; cons: ReactNode[]; prosHeading?: string; consHeading?: string }) {
  return (
    <div className="gk-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
      {[[prosHeading, pros, 'pro'], [consHeading, cons, 'con']].map(([h, list, kind]) => (
        <div key={kind as string} className="gk-box gk-procon" style={{ padding: 16 }}>
          <h4>{h as string}</h4>
          <BulletList items={list as ReactNode[]} marker={kind as 'pro' | 'con'} />
        </div>
      ))}
    </div>
  )
}

export function Steps({ steps }: { steps: { title: ReactNode; detail?: ReactNode }[] }) {
  return (
    <div className="gk-steps">
      {steps.map((s, i) => (
        <div key={i} className="gk-step">
          <div className="gk-step-n">{i + 1}</div>
          {i < steps.length - 1 ? <div className="gk-step-line" /> : null}
          <div><div className="gk-step-title">{s.title}</div>{s.detail ? <div className="gk-step-detail">{s.detail}</div> : null}</div>
        </div>
      ))}
    </div>
  )
}

export function Checklist({ items }: { items: { text: ReactNode; done?: boolean; meta?: ReactNode }[] }) {
  return (
    <ul className="gk-check">
      {items.map((it, i) => (
        <li key={i} className={it.done ? 'done' : undefined}>
          <span className={cx('gk-box-tick', it.done && 'on')} aria-label={it.done ? 'done' : 'not done'}>{it.done ? <Check size={11} strokeWidth={3} /> : null}</span>
          <span className="gk-check-text">{it.text}</span>
          {it.meta ? <span className="gk-meta">{it.meta}</span> : null}
        </li>
      ))}
    </ul>
  )
}

export function Status({ tone = 'neutral', children }: { tone?: Tone; children?: ReactNode }) {
  const c = tone === 'neutral' ? theme.text.secondary : toneColor(tone)
  return <span className="gk-pill" style={{ color: c, background: toneBg(tone === 'info' ? 'accent' : tone) }}><i />{children}</span>
}

export function Rows({ rows }: { rows: { lead?: ReactNode; title: ReactNode; detail?: ReactNode; meta?: ReactNode; status?: { label: ReactNode; tone?: Tone } }[] }) {
  const lead = rows.some((r) => r.lead)
  return (
    <div className="gk-rows">
      {rows.map((r, i) => (
        <div key={i} className={cx('gk-row', !lead && 'nolead')}>
          {lead ? <span className="gk-row-lead">{r.lead}</span> : null}
          <div>
            <div>{r.title}{r.status ? <span style={{ color: toneColor(r.status.tone) ?? theme.text.secondary }}> · {r.status.label}</span> : null}</div>
            {r.detail ? <div className="gk-row-detail">{r.detail}</div> : null}
          </div>
          <span className="gk-row-meta">{r.meta}</span>
        </div>
      ))}
    </div>
  )
}

export function Properties({ items }: { items: { label: ReactNode; value: ReactNode }[] }) {
  return <dl className="gk-props" style={{ margin: 0 }}>{items.map((it, i) => <div key={i} className="gk-prop"><dt>{it.label}</dt><dd>{it.value}</dd></div>)}</dl>
}

export function Metrics({ metrics, columns }: { metrics: { value: ReactNode; label: ReactNode; detail?: ReactNode; tone?: Tone }[]; columns?: number }) {
  return (
    <div className="gk-metrics" style={{ '--gk-mcols': columns ?? Math.min(4, metrics.length) } as CSSProperties}>
      {metrics.map((m, i) => (
        <div key={i}>
          <div className="gk-metric-value">{m.value}</div>
          <div className="gk-metric-label">{m.label}</div>
          {m.detail ? <div className="gk-metric-detail" style={{ color: toneColor(m.tone) }}>{m.detail}</div> : null}
        </div>
      ))}
    </div>
  )
}

type Cell = ReactNode | { text: ReactNode; tone?: Tone }
const isCellObj = (c: Cell): c is { text: ReactNode; tone?: Tone } => !!c && typeof c === 'object' && 'text' in (c as object) && !React.isValidElement(c)
const looksNumeric = (c: Cell) => { const t = isCellObj(c) ? c.text : c; return typeof t === 'number' || (typeof t === 'string' && /^[-+−]?[\d.,]+\s*(%|[A-Za-z]{2,4})?$|^(AED|USD|\$|€|£)\s?[-\d.,]+$/.test(t.trim())) }
export function Table({ columns, rows, align, caption }: { columns: ReactNode[]; rows: Cell[][]; align?: ('start' | 'end' | 'center' | 'left' | 'right')[]; caption?: ReactNode }) {
  const al = (i: number): 'left' | 'right' | 'center' => {
    const a = align?.[i]
    if (a === 'end' || a === 'right') return 'right'
    if (a === 'center') return 'center'
    if (a === 'start' || a === 'left') return 'left'
    return i > 0 && rows.length && rows.every((r) => r[i] === undefined || r[i] === '' || looksNumeric(r[i]!)) ? 'right' : 'left'
  }
  return (
    <div>
      <div className="gk-table-wrap">
        <table className="gk-table">
          <thead><tr>{columns.map((c, i) => <th key={i} style={{ textAlign: al(i) }}>{c}</th>)}</tr></thead>
          <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => (
            <td key={ci} style={{ textAlign: al(ci), color: isCellObj(c) ? toneColor(c.tone) : undefined }}>{isCellObj(c) ? c.text : (c as ReactNode)}</td>
          ))}</tr>)}</tbody>
        </table>
      </div>
      {caption ? <p className="gk-caption" style={{ marginTop: 8 }}>{caption}</p> : null}
    </div>
  )
}

export function Segmented<T extends string>({ options, value, onChange }: { options: (T | { value: T; label: ReactNode; count?: number })[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="gk-seg" role="tablist">
      {options.map((o) => {
        const opt = typeof o === 'object' ? o : { value: o, label: o }
        return (
          <button key={opt.value} type="button" role="tab" aria-selected={opt.value === value} className={opt.value === value ? 'on' : undefined} onClick={() => onChange(opt.value)}>
            {opt.label}{'count' in opt && opt.count !== undefined ? <small>{opt.count}</small> : null}
          </button>
        )
      })}
    </div>
  )
}

// ------------------------------------------------------------------------------------------------ charts

function Legend({ items, kind = 'dot' }: { items: { label: ReactNode; color: string; dashed?: boolean }[]; kind?: 'dot' | 'line' }) {
  return (
    <div className="gk-legend">
      {items.map((it, i) => (
        <span key={i}>
          {kind === 'line'
            ? <svg width="14" height="4"><line x1="0" y1="2" x2="14" y2="2" stroke={it.color} strokeWidth="2" strokeDasharray={it.dashed ? '2 2' : undefined} /></svg>
            : <i style={{ width: 7, height: 7, borderRadius: 7, background: it.color, display: 'inline-block' }} />}
          {it.label}
        </span>
      ))}
    </div>
  )
}
const seriesColor = (i: number) => theme.dataviz.categorical[i % theme.dataviz.categorical.length]!

function niceMax(v: number) {
  if (v <= 0) return 1
  const p = Math.pow(10, Math.floor(Math.log10(v)))
  const n = v / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p
}

export function Bars({ bars, emphasis, max, format }: { bars: { label: ReactNode; value: number; display?: ReactNode; meta?: ReactNode; max?: number; tone?: Tone }[]; emphasis?: number; max?: number; format?: (v: number) => string }) {
  const top = max ?? Math.max(...bars.map((b) => Math.abs(b.value)), 0)
  return (
    <div className="gk-box">
      <div className="gk-bars">
        {bars.map((b, i) => {
          const em = emphasis === undefined || emphasis === i
          const frac = Math.max(0, Math.min(1, Math.abs(b.value) / ((b.max ?? top) || 1)))
          const color = b.tone ? toneColor(b.tone)! : em ? theme.dataviz.categorical[0]! : theme.dataviz.dim
          return (
            <React.Fragment key={i}>
              <span className={cx('gk-bar-label', (emphasis === i) && 'em')}>{b.label}</span>
              <span className="gk-track"><span className="gk-fill" style={{ display: 'block', width: `${frac * 100}%`, background: color }} /></span>
              <span className="gk-bar-value">
                <span>{b.display ?? (format ? format(b.value) : fmtNum(b.value))}</span>
                {b.meta ? <small><span className="sep"> · </span>{b.meta}</small> : null}
              </span>
            </React.Fragment>
          )
        })}
      </div>
    </div>
  )
}

export function Columns({ points, emphasis: given, format, height = 340 }: { points: { label: string; value: number; display?: ReactNode }[]; emphasis?: number; format?: (v: number) => string; height?: number }) {
  const emphasis = given ?? points.reduce((m, p, i) => (p.value > (points[m]?.value ?? -Infinity) ? i : m), 0)
  const [ref, w] = useWidth<HTMLDivElement>()
  const top = Math.max(...points.map((p) => p.value), 0) || 1
  const H = Math.min(height, Math.max(200, w * 0.42))
  const plot = H - 48
  const slot = w / points.length
  const bw = Math.max(10, Math.min(28, slot * 0.45))
  return (
    <div className="gk-box">
      <div ref={ref}>
        <svg className="gk-svg" width="100%" height={H} viewBox={`0 0 ${w} ${H}`} role="img">
          {points.map((p, i) => {
            const h = Math.max(2, (p.value / top) * (plot - 8))
            const x = slot * i + slot / 2
            const em = emphasis === undefined ? true : emphasis === i
            return (
              <g key={i}>
                <rect x={x - bw / 2} y={22 + plot - 8 - h + 8} width={bw} height={h} rx={4} fill={em ? theme.dataviz.categorical[0] : theme.dataviz.dim} />
                <text x={x} y={22 + plot - h - 6} textAnchor="middle" fontSize="12" fill={emphasis === i ? theme.text.primary : theme.text.secondary} fontWeight={emphasis === i ? 600 : 400}>{p.display ?? (format ? format(p.value) : fmtNum(p.value))}</text>
                <text x={x} y={H - 6} textAnchor="middle" fontSize="12" fill={emphasis === i ? theme.text.primary : theme.text.tertiary} fontWeight={emphasis === i ? 600 : 400}>{p.label}</text>
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}

function YAxis({ max, w, top, plot, left, format }: { max: number; w: number; top: number; plot: number; left: number; format?: (v: number) => string }) {
  const ticks = [0, max / 2, max]
  return (
    <g>
      {ticks.map((t, i) => {
        const y = top + plot - (t / max) * plot
        return (
          <g key={i}>
            <line x1={left} x2={w} y1={y} y2={y} stroke={theme.line} strokeWidth="1" />
            <text x={left - 8} y={y + 4} textAnchor="end" fontSize="12" fill={theme.text.tertiary}>{format ? format(t) : fmtNum(t)}</text>
          </g>
        )
      })}
    </g>
  )
}

export function ColumnSeries({ labels, series, format, height = 360 }: { labels: string[]; series: { name: string; values: number[] }[]; format?: (v: number) => string; height?: number }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const max = niceMax(Math.max(...series.flatMap((s) => s.values), 0))
  const left = 56, top = 8, H = Math.min(height, Math.max(220, w * 0.4)), plot = H - top - 26
  const slot = (w - left) / labels.length
  const bw = Math.max(6, Math.min(20, (slot * 0.6) / series.length))
  return (
    <div className="gk-box">
      <Legend kind="line" items={series.map((s, i) => ({ label: s.name, color: seriesColor(i) }))} />
      <div ref={ref}>
        <svg className="gk-svg" width="100%" height={H} viewBox={`0 0 ${w} ${H}`} role="img">
          <YAxis max={max} w={w} top={top} plot={plot} left={left} format={format} />
          {labels.map((l, li) => {
            const cx0 = left + slot * li + slot / 2 - (bw * series.length + 4 * (series.length - 1)) / 2
            return (
              <g key={li}>
                {series.map((s, si) => {
                  const v = s.values[li] ?? 0
                  const h = (v / max) * plot
                  return v > 0 ? <rect key={si} x={cx0 + si * (bw + 4)} y={top + plot - h} width={bw} height={h} rx={4} fill={seriesColor(si)} /> : null
                })}
                <text x={left + slot * li + slot / 2} y={H - 6} textAnchor="middle" fontSize="12" fill={theme.text.tertiary}>{l}</text>
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}

export function LineChart({ points, secondary, labels, ceiling, floor = 0, format, annotations, height = 360, area = true }: {
  points: { label: string; value: number }[]; secondary?: { label?: string; values: number[] }; labels?: string[]; ceiling?: number; floor?: number
  format?: (v: number) => string; annotations?: { at: number; label: string }[]; height?: number; area?: boolean
}) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const all = [...points.map((p) => p.value), ...(secondary?.values ?? [])]
  const max = ceiling ?? niceMax(Math.max(...all, 0))
  const left = 56, top = 8, right = 8, H = Math.min(height, Math.max(220, w * 0.38)), plot = H - top - 26
  const x = (i: number) => left + (points.length <= 1 ? 0 : (i / (points.length - 1)) * (w - left - right))
  const y = (v: number) => top + plot - ((v - floor) / (max - floor || 1)) * plot
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.value)}`).join(' ')
  const sec = secondary?.values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ')
  const names = labels ?? ['Value', secondary?.label ?? 'Plan']
  return (
    <div className="gk-box">
      <Legend kind="line" items={[{ label: names[0], color: theme.dataviz.categorical[0]! }, ...(secondary ? [{ label: secondary.label ?? names[1], color: theme.dataviz.other, dashed: true }] : [])]} />
      <div ref={ref}>
        <svg className="gk-svg" width="100%" height={H} viewBox={`0 0 ${w} ${H}`} role="img">
          <YAxis max={max} w={w} top={top} plot={plot} left={left} format={format} />
          {area ? <path d={`${path} L${x(points.length - 1)},${top + plot} L${x(0)},${top + plot} Z`} fill="#0b2a52" opacity="0.85" /> : null}
          {sec ? <path d={sec} fill="none" stroke={theme.dataviz.other} strokeWidth="1.5" strokeDasharray="3 3" /> : null}
          <path d={path} fill="none" stroke={theme.dataviz.categorical[0]} strokeWidth="2" strokeLinejoin="round" />
          {points.map((p, i) => p.label ? <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'} fontSize="12" fill={theme.text.tertiary}>{p.label}</text> : null)}
          {annotations?.map((a, i) => (
            <g key={i}>
              <circle cx={x(a.at)} cy={y(points[a.at]?.value ?? 0)} r="3.5" fill={theme.dataviz.categorical[0]} />
              <text x={Math.min(x(a.at), w - 2)} y={y(points[a.at]?.value ?? 0) + 22} textAnchor="end" fontSize="12" fill={theme.text.secondary}>{a.label}</text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  )
}

type Axis = { name?: string; unit?: string; format?: (v: number) => string }
export function Scatter({ points, x: xa = {}, y: ya = {}, size, trend, height = 300 }: { points: { x: number; y: number; label?: string; size?: number; series?: string }[]; x?: Axis; y?: Axis; size?: Axis; trend?: boolean; height?: number }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const seriesNames = [...new Set(points.map((p) => p.series).filter(Boolean))] as string[]
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y)
  const x0 = Math.min(...xs), x1 = Math.max(...xs)
  const yStep = niceMax((Math.max(...ys) - Math.min(...ys) || 1) / 5)
  const yMin = Math.floor(Math.min(...ys) / yStep) * yStep, yMax = Math.ceil(Math.max(...ys) / yStep + 0.5) * yStep
  const left = 52, top = 10, right = 14, H = height, plot = H - top - 28
  const px = (v: number) => left + ((v - x0) / (x1 - x0 || 1)) * (w - left - right)
  const py = (v: number) => top + plot - ((v - yMin) / (yMax - yMin || 1)) * plot
  const sizes = points.map((p) => p.size ?? 1), sMin = Math.min(...sizes), sMax = Math.max(...sizes)
  const r = (s?: number) => (size && sMax > sMin ? 5 + ((s! - sMin) / (sMax - sMin)) * 4 : 6)
  const xticks = [...new Set(xs)].sort((a, b) => a - b)
  const yticks = Array.from({ length: Math.round((yMax - yMin) / yStep) + 1 }, (_, i) => yMin + yStep * i)
  let line: [number, number, number, number] | null = null
  if (trend && points.length > 1) {
    const n = points.length, mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n
    const k = xs.reduce((s, v, i) => s + (v - mx) * (ys[i]! - my), 0) / (xs.reduce((s, v) => s + (v - mx) ** 2, 0) || 1)
    line = [px(x0), py(my + k * (x0 - mx)), px(x1), py(my + k * (x1 - mx))]
  }
  return (
    <div className="gk-box">
      {seriesNames.length > 1 ? <Legend items={seriesNames.map((s, i) => ({ label: s, color: seriesColor(i) }))} /> : null}
      <div ref={ref}>
        <svg className="gk-svg" width="100%" height={H} viewBox={`0 0 ${w} ${H}`} role="img">
          {yticks.map((t, i) => <g key={i}><line x1={left} x2={w} y1={py(t)} y2={py(t)} stroke={theme.line} /><text x={left - 8} y={py(t) + 4} textAnchor="end" fontSize="12" fill={theme.text.tertiary}>{ya.format ? ya.format(t) : fmtNum(t)}</text></g>)}
          {xticks.map((t, i) => <text key={i} x={px(t)} y={H - 6} textAnchor={i === 0 ? 'start' : i === xticks.length - 1 ? 'end' : 'middle'} fontSize="12" fill={theme.text.tertiary}>{xa.format ? xa.format(t) : `${fmtNum(t)}${xa.unit ? ` ${xa.unit}` : ''}`}</text>)}
          {line ? <line x1={line[0]} y1={line[1]} x2={line[2]} y2={line[3]} stroke={theme.dataviz.other} strokeDasharray="3 3" /> : null}
          {points.map((p, i) => <circle key={i} cx={px(p.x)} cy={py(p.y)} r={r(p.size)} fill={seriesColor(Math.max(0, seriesNames.indexOf(p.series ?? '')))}><title>{`${p.label ?? ''} ${xa.name ?? 'x'}: ${p.x}, ${ya.name ?? 'y'}: ${p.y}`}</title></circle>)}
        </svg>
      </div>
    </div>
  )
}

export function Pie({ parts, total, label, size = 120 }: { parts: { label: ReactNode; value: number; display?: ReactNode }[]; total?: ReactNode; label?: ReactNode; size?: number }) {
  const sum = parts.reduce((s, p) => s + p.value, 0) || 1
  const colors = parts.map((_, i) => (i < 3 ? theme.dataviz.categorical[i]! : theme.dataviz.other))
  const R = size / 2, rIn = R * 0.6, gap = parts.length > 1 ? 0.012 : 0
  let a = -Math.PI / 2
  const arcs = parts.map((p, i) => {
    const span = (p.value / sum) * Math.PI * 2
    const s = a + gap, e = a + span - gap
    a += span
    const large = e - s > Math.PI ? 1 : 0
    const pt = (ang: number, rr: number) => `${R + rr * Math.cos(ang)},${R + rr * Math.sin(ang)}`
    return <path key={i} d={`M${pt(s, R)} A${R},${R} 0 ${large} 1 ${pt(e, R)} L${pt(e, rIn)} A${rIn},${rIn} 0 ${large} 0 ${pt(s, rIn)} Z`} fill={colors[i]} />
  })
  return (
    <div className="gk-box">
      <div className="gk-pie">
        <div style={{ position: 'relative', width: size, height: size, flex: 'none' }}>
          <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>{arcs}</svg>
          {total !== undefined ? (
            <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center', lineHeight: 1.2 }}>
              <div><div style={{ fontSize: 13, fontWeight: 600, maxWidth: rIn * 1.7, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{total}</div>{label ? <div style={{ fontSize: 12, color: theme.text.secondary }}>{label}</div> : null}</div>
            </div>
          ) : null}
        </div>
        <div className="gk-pie-legend">
          {parts.map((p, i) => (
            <span key={i}>
              <i style={{ width: 7, height: 7, borderRadius: 7, background: colors[i], display: 'inline-block' }} />
              <b style={{ fontWeight: i === 0 ? 600 : 400 }}>{p.display ?? fmtNum(p.value)}</b>
              <span style={{ color: theme.text.secondary }}>{p.label}</span>
              <span style={{ color: theme.text.tertiary }}>{Math.round((p.value / sum) * 100)}%</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

export function StackedBars({ series, bars }: { series: string[]; bars: { label: ReactNode; values: number[]; display?: ReactNode }[] }) {
  const max = Math.max(...bars.map((b) => b.values.reduce((s, v) => s + v, 0)), 0) || 1
  return (
    <div className="gk-box">
      <Legend items={series.map((s, i) => ({ label: s, color: seriesColor(i) }))} />
      <div style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '10px 12px', alignItems: 'center', fontSize: 14 }}>
        {bars.map((b, i) => (
          <React.Fragment key={i}>
            <span style={{ color: theme.text.secondary, textAlign: 'right' }}>{b.label}</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span style={{ display: 'flex', gap: 2, width: `${(b.values.reduce((s, v) => s + v, 0) / max) * 82}%`, minWidth: 4 }}>
                {b.values.map((v, j) => v > 0 ? <span key={j} style={{ flex: v, height: 10, borderRadius: 2, background: seriesColor(j) }} /> : null)}
              </span>
              <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{b.display ?? fmtNum(b.values.reduce((s, v) => s + v, 0))}</span>
            </span>
          </React.Fragment>
        ))}
      </div>
    </div>
  )
}

const rampColor = (v: number, max: number) => (v <= 0 ? theme.dataviz.empty : theme.dataviz.ramp[Math.min(theme.dataviz.ramp.length - 1, Math.max(0, Math.ceil((v / (max || 1)) * theme.dataviz.ramp.length) - 1))]!)
function RampLegend({ low = 'Fewer', high = 'More' }: { low?: string; high?: string }) {
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: theme.text.secondary }}>{low}{theme.dataviz.ramp.map((c) => <i key={c} style={{ width: 14, height: 9, borderRadius: 2, background: c, display: 'inline-block' }} />)}{high}</span>
}

export function Heatmap({ rows, columns, values, max }: { rows: string[]; columns: string[]; values: number[][]; max?: number }) {
  const top = max ?? Math.max(...values.flat(), 0)
  return (
    <div className="gk-box">
      <div style={{ marginBottom: 12 }}><RampLegend /></div>
      <div className="gk-scroll-x">
        <div style={{ display: 'inline-grid', gridTemplateColumns: `auto repeat(${columns.length}, 54px)`, gap: 4, fontSize: 12, alignItems: 'center' }}>
          <span />
          {columns.map((c) => <span key={c} style={{ color: theme.text.secondary, padding: '0 0 4px' }}>{c}</span>)}
          {rows.map((r, ri) => (
            <React.Fragment key={r}>
              <span style={{ color: theme.text.secondary, paddingRight: 10 }}>{r}</span>
              {columns.map((c, ci) => <span key={c} title={`${r} · ${c}: ${values[ri]?.[ci] ?? 0}`} style={{ height: 26, borderRadius: 5, background: rampColor(values[ri]?.[ci] ?? 0, top) }} />)}
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>
  )
}

const parseDay = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y!, (m ?? 1) - 1, dd ?? 1)) }
const isoDay = (d: Date) => d.toISOString().slice(0, 10)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function CalendarHeatmap({ days, from, to, max, note }: { days: { date: string; value: number }[]; from?: string; to?: string; max?: number; note?: ReactNode }) {
  const map = new Map(days.map((d) => [d.date, d.value]))
  const end = to ? parseDay(to) : new Date()
  const start = from ? parseDay(from) : new Date(end.getTime() - 83 * 864e5)
  const first = new Date(start.getTime() - ((start.getUTCDay() + 6) % 7) * 864e5)
  const weeks: Date[][] = []
  for (let d = new Date(first); d <= end; d = new Date(d.getTime() + 7 * 864e5)) weeks.push(Array.from({ length: 7 }, (_, i) => new Date(d.getTime() + i * 864e5)))
  const top = max ?? Math.max(...days.map((d) => d.value), 1)
  return (
    <div className="gk-box">
      <div className="gk-scroll-x">
        <div style={{ display: 'grid', gridTemplateColumns: `30px repeat(${weeks.length}, 13px)`, gridTemplateRows: '16px repeat(7, 13px)', gap: 2, fontSize: 11, color: theme.text.secondary }}>
          <span />
          {weeks.map((w, i) => { const first = w.find((d) => d.getUTCDate() === 1 && d <= end); const lead = i === 0 ? w.find((d) => d >= start) ?? w[0]! : first; return <span key={i} style={{ whiteSpace: 'nowrap', overflow: 'visible' }}>{lead ? MONTHS[lead.getUTCMonth()] : ''}</span> })}
          {[0, 1, 2, 3, 4, 5, 6].map((r) => (
            <React.Fragment key={r}>
              <span style={{ lineHeight: '13px' }}>{r === 0 ? 'Mon' : r === 2 ? 'Wed' : r === 4 ? 'Fri' : ''}</span>
              {weeks.map((w, wi) => { const d = w[r]!; const inRange = d >= start && d <= end; const v = map.get(isoDay(d)) ?? 0; return <span key={wi} title={inRange ? `${isoDay(d)}: ${v}` : undefined} style={{ width: 13, height: 13, borderRadius: 3, background: inRange ? rampColor(v, top) : 'transparent' }} /> })}
            </React.Fragment>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginTop: 14, fontSize: 12, color: theme.text.secondary }}>
        <span>{note}</span><RampLegend low="Less" />
      </div>
    </div>
  )
}

export function Matrix2x2({ axes, quadrants, points, height = 360 }: { axes: { x: [string, string]; y: [string, string] }; quadrants?: [string, string, string, string]; points: { label: string; x: number; y: number }[]; height?: number }) {
  const q = quadrants ?? ['', '', '', '']
  return (
    <div className="gk-box">
      <div style={{ display: 'grid', gridTemplateColumns: '18px 1fr', gap: 8 }}>
        <div style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', display: 'flex', justifyContent: 'space-between', fontSize: 12, color: theme.text.tertiary }}><span>{axes.y[0]}</span><span>{axes.y[1]} ↑</span></div>
        <div>
          <div style={{ position: 'relative', height, border: `1px solid ${theme.line}`, borderRadius: 8 }}>
            <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, borderLeft: `1px dashed ${theme.line}` }} />
            <div style={{ position: 'absolute', top: '50%', left: 0, right: 0, borderTop: `1px dashed ${theme.line}` }} />
            {[[q[0], { left: 12, top: 8 }], [q[1], { left: 'calc(50% + 12px)', top: 8 }], [q[2], { left: 12, bottom: 8 }], [q[3], { left: 'calc(50% + 12px)', bottom: 8 }]].map(([t, pos], i) => (
              <span key={i} style={{ position: 'absolute', fontSize: 12, color: theme.text.secondary, ...(pos as CSSProperties) }}>{t as string}</span>
            ))}
            {points.map((p, i) => (
              <span key={i} style={{ position: 'absolute', left: `${p.x * 100}%`, top: `${(1 - p.y) * 100}%`, transform: 'translate(-5px, -50%)', display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, whiteSpace: 'nowrap', maxWidth: '50%' }}>
                <i style={{ width: 9, height: 9, borderRadius: 9, background: theme.dataviz.categorical[0], flex: 'none' }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.label}</span>
              </span>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: theme.text.tertiary, marginTop: 6 }}><span>{axes.x[0]}</span><span>{axes.x[1]} →</span></div>
        </div>
      </div>
    </div>
  )
}

export function Venn({ sets, overlap }: { sets: { label: string; count?: ReactNode; items?: string[] }[]; overlap?: ReactNode }) {
  const n = Math.min(3, sets.length)
  const W = 560, H = n === 3 ? 340 : 230, r = 82
  const centers = n === 3 ? [[W / 2 - 60, 100], [W / 2 + 60, 100], [W / 2, 180]] : [[W / 2 - 55, 115], [W / 2 + 55, 115]]
  const fills = ['#0b2a52', '#3a2508', '#073a33']
  return (
    <div className="gk-box" style={{ display: 'flex', justifyContent: 'center' }}>
      <svg className="gk-svg" width="100%" viewBox={`0 0 ${W} ${H}`} style={{ maxWidth: W }} role="img">
        {centers.slice(0, n).map(([cx0, cy0], i) => <circle key={i} cx={cx0} cy={cy0} r={r} fill={fills[i]} fillOpacity="0.75" stroke={seriesColor(i)} strokeWidth="1" />)}
        {sets.slice(0, n).map((s, i) => {
          const [cx0, cy0] = centers[i]!
          const leftSide = i === 0
          const tx = leftSide ? cx0! - r - 6 : i === 1 ? cx0! + r + 6 : cx0! + r * 0.55
          const ty = i === 2 ? cy0! + r * 0.75 : cy0! - r + 26
          const anchor = leftSide ? 'end' : 'start'
          const lines = [s.count ? String(s.count) : '', ...(s.items ?? []).slice(0, 4)].filter(Boolean)
          return (
            <g key={i}>
              <text x={tx} y={ty} textAnchor={anchor} fontSize="12" fontWeight="600" fill={theme.text.primary}>{s.label}</text>
              {lines.map((l, j) => <text key={j} x={tx} y={ty + 16 * (j + 1)} textAnchor={anchor} fontSize="12" fill={theme.text.secondary}>{l}</text>)}
            </g>
          )
        })}
        {overlap ? <text x={W / 2} y={n === 3 ? 132 : 119} textAnchor="middle" fontSize="12" fill={theme.text.primary}>{overlap}</text> : null}
      </svg>
    </div>
  )
}

type DNode = { id: string; label: string; detail?: string; kind?: 'box' | 'terminal' | 'decision' | 'person' }
type DEdge = { from: string; to: string; label?: string; dashed?: boolean }
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('')
export function Diagram({ nodes, edges, direction = 'vertical' }: { nodes: DNode[]; edges: DEdge[]; direction?: 'vertical' | 'horizontal' }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  // Rank each node by its longest path from a start node, then spread each rank across the width.
  const rank = new Map<string, number>()
  const incoming = new Map(nodes.map((n) => [n.id, 0]))
  edges.forEach((e) => incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1))
  nodes.forEach((n) => { if (!incoming.get(n.id)) rank.set(n.id, 0) })
  if (!rank.size && nodes[0]) rank.set(nodes[0].id, 0)
  for (let pass = 0; pass < nodes.length; pass++) {
    for (const e of edges) {
      const r = rank.get(e.from)
      if (r !== undefined && (rank.get(e.to) ?? -1) < r + 1 && r + 1 < nodes.length) rank.set(e.to, r + 1)
    }
  }
  nodes.forEach((n) => { if (!rank.has(n.id)) rank.set(n.id, 0) })
  const ranks: string[][] = []
  nodes.forEach((n) => { const r = rank.get(n.id)!; (ranks[r] ??= []).push(n.id) })
  const horizontal = direction === 'horizontal' && w > 640
  const NW = Math.min(170, Math.max(120, w / 4)), NH = 52, GAP = horizontal ? 70 : 56
  const pos = new Map<string, { x: number; y: number }>()
  ranks.forEach((ids, r) => ids.forEach((id, i) => {
    const across = (i + 1) / (ids.length + 1)
    pos.set(id, horizontal ? { x: 20 + r * (NW + GAP), y: 30 + across * (ids.length * (NH + 30)) - NH / 2 } : { x: across * w - NW / 2, y: 10 + r * (NH + GAP) })
  }))
  const H = horizontal ? Math.max(...ranks.map((r) => r.length)) * (NH + 30) + 60 : ranks.length * (NH + GAP) + 10
  const center = (id: string) => { const p = pos.get(id)!; return { x: p.x + NW / 2, y: p.y + NH / 2 } }
  const byId = new Map(nodes.map((n) => [n.id, n]))
  return (
    <div className="gk-box">
      <div ref={ref} style={{ position: 'relative', height: H }}>
        <svg width={w} height={H} style={{ position: 'absolute', inset: 0 }} className="gk-svg">
          <defs><marker id="gk-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1L9 5L1 9" fill="none" stroke={theme.text.secondary} strokeWidth="1.5" /></marker></defs>
          {edges.map((e, i) => {
            if (!pos.has(e.from) || !pos.has(e.to)) return null
            const a = center(e.from), b = center(e.to)
            const sx = a.x, sy = horizontal ? a.y : a.y + NH / 2, tx = b.x, ty = horizontal ? b.y : b.y - NH / 2 - 4
            const ax = horizontal ? a.x + NW / 2 : sx, bx = horizontal ? b.x - NW / 2 - 4 : tx
            return (
              <g key={i}>
                <line x1={ax} y1={sy} x2={bx} y2={ty} stroke={theme.text.secondary} strokeWidth="1.2" strokeDasharray={e.dashed ? '4 3' : undefined} markerEnd="url(#gk-arrow)" />
                {e.label ? <text x={(ax + bx) / 2 + 8} y={(sy + ty) / 2} fontSize="12" fill={theme.text.secondary}>{e.label}</text> : null}
              </g>
            )
          })}
        </svg>
        {nodes.map((n) => {
          const p = pos.get(n.id)!
          const kind = byId.get(n.id)?.kind ?? 'box'
          const base: CSSProperties = { position: 'absolute', left: p.x, top: p.y, width: NW, minHeight: NH, display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, background: 'var(--gk-bg)' }
          if (kind === 'decision') return (
            <div key={n.id} style={{ ...base, justifyContent: 'center', textAlign: 'center' }}>
              <svg width={NW} height={NH} style={{ position: 'absolute', inset: 0 }}><polygon points={`${NW / 2},1 ${NW - 1},${NH / 2} ${NW / 2},${NH - 1} 1,${NH / 2}`} fill="var(--gk-bg)" stroke="#3a3a3c" /></svg>
              <span style={{ position: 'relative', fontWeight: 500, fontSize: 13, padding: '0 18px' }}>{n.label}</span>
            </div>
          )
          return (
            <div key={n.id} style={{ ...base, border: '1px solid #3a3a3c', borderRadius: kind === 'terminal' ? 999 : 10, padding: kind === 'terminal' ? '6px 14px' : '8px 12px', justifyContent: kind === 'terminal' ? 'center' : 'flex-start' }}>
              {kind === 'person' ? <Avatar name={n.label} size={26} /> : kind === 'box' ? <i style={{ width: 3, alignSelf: 'stretch', borderRadius: 3, background: '#5a5a5e' }} /> : null}
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 500 }}>{n.label}</span>
                {n.detail ? <span style={{ display: 'block', fontSize: 12, color: theme.text.secondary }}>{n.detail}</span> : null}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------------------------------------ calendars

const hourLabel = (h: number) => { const hh = Math.floor(h) % 24; return `${hh % 12 === 0 ? 12 : hh % 12} ${hh < 12 ? 'AM' : 'PM'}` }
type CalEvent = { start: number; end: number; title: string; selected?: boolean; free?: boolean; flag?: boolean }

export function DayView({ start = 8, end = 20, events, mark, hourHeight = 44 }: { start?: number; end?: number; events: CalEvent[]; mark?: { at: number; label?: string }; hourHeight?: number }) {
  const y = (h: number) => (h - start) * hourHeight + 8
  return (
    <div className="gk-box">
      <div style={{ position: 'relative', height: (end - start) * hourHeight + 16 }}>
        {Array.from({ length: end - start + 1 }, (_, i) => (
          <div key={i} style={{ position: 'absolute', left: 0, right: 0, top: y(start + i), display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 52, textAlign: 'right', fontSize: 12, color: theme.text.secondary, transform: 'translateY(-50%)' }}>{hourLabel(start + i)}</span>
            <span style={{ flex: 1, borderTop: `1px solid ${theme.line}` }} />
          </div>
        ))}
        {events.map((e, i) => (
          <div key={i} className={cx('gk-ev', e.selected && 'sel', e.free && 'free')} style={{ left: 72, right: 60, top: y(e.start) + 2, height: Math.max(20, (e.end - e.start) * hourHeight - 4) }}>{e.title}</div>
        ))}
        {mark ? (
          <div style={{ position: 'absolute', left: 58, right: 0, top: y(mark.at), display: 'flex', alignItems: 'center', gap: 6 }}>
            <i style={{ width: 7, height: 7, borderRadius: 7, background: '#ff3b30' }} /><span style={{ flex: 1, borderTop: '1.5px solid #ff3b30' }} />
            {mark.label ? <span style={{ fontSize: 12, color: '#ff6961', whiteSpace: 'nowrap' }}>{mark.label}</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
export function WeekView({ week, start = 7, end = 20, events, today, now, hourHeight = 44 }: { week: string; start?: number; end?: number; events: (CalEvent & { date: string })[]; today?: string; now?: number; hourHeight?: number }) {
  const monday = parseDay(week)
  const days = Array.from({ length: 7 }, (_, i) => new Date(monday.getTime() + i * 864e5))
  const y = (h: number) => (h - start) * hourHeight
  return (
    <div className="gk-box gk-scroll-x">
      <div style={{ minWidth: 620 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '56px repeat(7, 1fr)', fontSize: 12, paddingBottom: 6, borderBottom: `1px solid ${theme.line}` }}>
          <span />
          {days.map((d, i) => { const iso = isoDay(d); return <span key={i} style={{ color: theme.text.secondary, paddingLeft: 6 }}>{DOW[i]} {iso === today ? <span className="gk-today">{d.getUTCDate()}</span> : <b style={{ color: theme.text.primary, fontWeight: 500 }}>{d.getUTCDate()}</b>}</span> })}
        </div>
        <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: '56px repeat(7, 1fr)', height: (end - start) * hourHeight + 12 }}>
          <div style={{ position: 'relative' }}>{Array.from({ length: end - start + 1 }, (_, i) => <span key={i} style={{ position: 'absolute', right: 8, top: y(start + i) + 6, fontSize: 12, color: theme.text.secondary }}>{hourLabel(start + i)}</span>)}</div>
          {days.map((d, di) => {
            const iso = isoDay(d)
            return (
              <div key={di} style={{ position: 'relative', borderLeft: `1px solid ${theme.line}` }}>
                {Array.from({ length: end - start }, (_, i) => <div key={i} style={{ position: 'absolute', left: 0, right: 0, top: y(start + i + 1) + 12, borderTop: `1px solid ${theme.line}` }} />)}
                {events.filter((e) => e.date === iso && e.end > start && e.start < end).map((e, i) => (
                  <div key={i} className={cx('gk-ev', e.selected && 'sel', e.free && 'free')} style={{ left: 3, right: 3, top: y(Math.max(start, e.start)) + 14, height: Math.max(20, (Math.min(end, e.end) - Math.max(start, e.start)) * hourHeight - 4) }}>{e.title}</div>
                ))}
                {iso === today && now !== undefined ? <div style={{ position: 'absolute', left: -3, right: 0, top: y(now) + 12, display: 'flex', alignItems: 'center' }}><i style={{ width: 7, height: 7, borderRadius: 7, background: '#ff3b30' }} /><span style={{ flex: 1, borderTop: '1.5px solid #ff3b30' }} /></div> : null}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export function MonthView({ month, events, today }: { month: string; events: { date: string; title: string }[]; today?: string }) {
  const first = parseDay(`${month}-01`)
  const lead = (first.getUTCDay() + 6) % 7
  const daysIn = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  const cells = Math.ceil((lead + daysIn) / 7) * 7
  return (
    <div className="gk-box">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', fontSize: 12, color: theme.text.secondary, paddingBottom: 8 }}>{DOW.map((d) => <span key={d} style={{ paddingLeft: 8 }}>{d}</span>)}</div>
      <div className="gk-month">
        {Array.from({ length: cells }, (_, i) => {
          const n = i - lead + 1
          if (n < 1 || n > daysIn) return <div key={i} />
          const iso = `${month}-${String(n).padStart(2, '0')}`
          return (
            <div key={i}>
              {iso === today ? <span className="gk-today">{n}</span> : <span style={{ paddingLeft: 3 }}>{n}</span>}
              {events.filter((e) => e.date === iso).map((e, j) => <span key={j} className="gk-chip" title={e.title}>{e.title}</span>)}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------------------------------------ references and people

export function LinkCards({ links }: { links: { title: string; site?: string; href: string; date?: string }[] }) {
  return (
    <div className="gk-links">
      {links.map((l, i) => (
        <a key={i} className="gk-link" href={l.href} target="_blank" rel="noopener noreferrer">
          <span className="gk-link-icon"><Link2 size={14} /></span>
          <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: 'block' }}>{l.title}</span><span className="gk-link-site">{[l.site ?? (() => { try { return new URL(l.href).hostname.replace(/^www\./, '') } catch { return '' } })(), l.date].filter(Boolean).join(' · ')}</span></span>
          <ArrowUpRight size={14} color={theme.text.secondary} />
        </a>
      ))}
    </div>
  )
}

const AVATAR_COLORS = ['#ff9f0a', '#1a8cff', '#1fbfa5', '#bf5af2', '#ff5f57', '#30b0c7']
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
export function Avatar({ name, size = 32, color }: { name: string; size?: number; color?: string }) {
  return <span className="gk-avatar" title={name} style={{ width: size, height: size, fontSize: Math.max(9, size * 0.36), background: color ?? AVATAR_COLORS[hash(name) % AVATAR_COLORS.length] }}>{initials(name)}</span>
}
export function AvatarStack({ people, size = 28, label }: { people: { name: string; color?: string }[]; size?: number; label?: ReactNode }) {
  const names = people.map((p) => p.name)
  return (
    <div className="gk-stack">
      <span className="gk-stack-faces">{people.slice(0, 5).map((p, i) => <Avatar key={i} name={p.name} size={size} color={p.color} />)}</span>
      <span style={{ lineHeight: 1.3 }}>
        {label ? <span style={{ display: 'block', fontWeight: 500 }}>{label}</span> : null}
        <span style={{ display: 'block', fontSize: 12, color: theme.text.secondary }}>{names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]}</span>
      </span>
    </div>
  )
}

// ------------------------------------------------------------------------------------------------ layout and text bits

export function Grid({ columns = 2, plain, children }: { columns?: number; plain?: boolean; children?: ReactNode }) {
  return (
    <Depth.Provider value={1}>
      <div className={cx('gk-grid', plain ? 'gk-plain' : 'gk-cards')} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>{children}</div>
    </Depth.Provider>
  )
}

export function CodeBlock({ children, maxHeight, language }: { children?: ReactNode; maxHeight?: number; language?: string }) {
  const [copied, setCopied] = useState(false)
  const text = typeof children === 'string' ? children : String(children ?? '')
  return (
    <pre className="gk-code" style={{ maxHeight }} data-language={language}>
      <button type="button" className="gk-copy" aria-label="Copy" onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }}>{copied ? <Check size={14} /> : <Copy size={14} />}</button>
      {text}
    </pre>
  )
}

export function Equation({ label, children }: { label?: ReactNode; children?: ReactNode }) {
  return <div className="gk-eq" role="math"><span>{children}</span>{label ? <span className="gk-eq-label">{label}</span> : null}</div>
}
export function Frac({ num, den }: { num: ReactNode; den: ReactNode }) {
  return <span className="gk-frac"><span>{num}</span><span>{den}</span></span>
}
export function Divider() { return <hr className="gk-hr" /> }

// ------------------------------------------------------------------------------------------------ controls (change the view, never save)

export function Input({ label, value, onChange, type = 'text', placeholder, onEnter }: { label?: ReactNode; value: string; onChange: (v: string) => void; type?: string; placeholder?: string; onEnter?: () => void }) {
  return <label className="gk-field">{label}<input className="gk-input" type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onEnter?.() }} /></label>
}
export function Select<T extends string>({ label, options, value, onChange }: { label?: ReactNode; options: (T | { value: T; label: string })[]; value: T; onChange: (v: T) => void }) {
  return (
    <label className="gk-field">{label}
      <select className="gk-select" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => { const opt = typeof o === 'object' ? o : { value: o, label: o }; return <option key={opt.value} value={opt.value}>{opt.label}</option> })}
      </select>
    </label>
  )
}
export function Toggle({ label, value, onChange }: { label?: ReactNode; value: boolean; onChange: (v: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={value} className={cx('gk-toggle', value && 'on')} onClick={() => onChange(!value)}><span className="gk-switch" />{label}</button>
}
export function Button({ label, children, variant, onClick }: { label?: ReactNode; children?: ReactNode; variant?: 'primary' | 'secondary'; onClick?: () => void }) {
  return <button type="button" className={cx('gk-btn', variant === 'primary' && 'primary')} onClick={onClick}>{label ?? children}</button>
}
/** A recorded status (as of a date), not something the reader can tick. */
export function Checkbox({ label, value }: { label?: ReactNode; value?: boolean }) {
  return <div className="gk-checkbox"><span className={cx('gk-box-tick', value && 'on')}>{value ? <Check size={11} strokeWidth={3} /> : null}</span>{label}</div>
}

// ------------------------------------------------------------------------------------------------ songs

/** Themes the whole page from a song's artwork color: a deep two-stop gradient behind white text (black text when
 *  the color is light), set on <html> so the open page and the small card preview both take it. */
function useArtTheme(color?: string) {
  useEffect(() => {
    const root = document.documentElement
    root.classList.add('gk-has-song')
    const m = /^#?([0-9a-f]{6})$/i.exec((color ?? '').trim())
    if (!m) return () => root.classList.remove('gk-has-song')
    const n = parseInt(m[1]!, 16)
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    const mix = (k: number) => `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`
    // a light cover color is deepened first, so the lyrics stay white and readable everywhere on the page
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
    const top = lum > 0.35 ? 0.35 / lum : 1
    root.style.setProperty('--gk-art-bg', `linear-gradient(180deg, ${mix(top)} 0%, ${mix(top * 0.55)} 55%, ${mix(top * 0.28)} 100%)`)
    root.style.setProperty('--gk-bg', mix(top * 0.55))
    root.style.setProperty('--gk-art-fg', '#fff')
    root.style.setProperty('--gk-art-fg2', 'rgba(255,255,255,.82)')
    root.style.setProperty('--gk-art-fg3', 'rgba(255,255,255,.6)')
    root.classList.add('gk-themed')
    return () => { root.classList.remove('gk-themed', 'gk-has-song') }
  }, [color])
}

type LyricLine = string | { text: string; translation?: string; note?: string }
type Verse = { label?: string; chorus?: boolean; lines: LyricLine[] }

/** A song's lyrics as a page, built in so every owner gets it (the Lyrics bot hand-made these, 25 Nov 2026):
 *  the song header (cover, artist, album, year), then each verse with its label; a line can carry a translation and
 *  a note. With translations there is a switch: original, both, side by side, or translation only. Lines follow their
 *  own writing direction, so Arabic and English mix in one song. */
export function Lyrics({ song, artist, album, year, cover, color, apple, spotify, language, translationLanguage, verses, about }: {
  song: string; artist?: string; album?: string; year?: ReactNode; cover?: string; language?: string; translationLanguage?: string
  /** the artwork's main color (#rrggbb): the whole page takes it as a deep gradient (Owner, 25 Nov 2026) */
  color?: string; apple?: string; spotify?: string
  verses: Verse[]; about?: ReactNode
}) {
  useStyles()
  useArtTheme(color)
  const lines = (verses ?? []).flatMap((v) => v.lines ?? [])
  const translated = lines.some((l) => typeof l === 'object' && !!l?.translation)
  const noted = lines.some((l) => typeof l === 'object' && !!l?.note)
  type View = 'both' | 'side' | 'original' | 'translation'
  const [view, setView] = useState<View>('both')
  const [notes, setNotes] = useState(true)
  const original = language || 'Original'
  const other = translationLanguage || 'Translation'
  const meta = [album, year].filter(Boolean)
  // The header is the song: big artwork in the middle, then the title, artist and album below it. The Page's own
  // h1 steps aside while a Lyrics part is on the page (useArtTheme), so the title isn't said twice.
  return (
    <>
      <div className="gk-song">
        {cover ? <img className="gk-song-cover" src={cover} alt="" /> : null}
        <div className="gk-song-title" dir="auto">{song}</div>
        {artist ? <div className="gk-song-by" dir="auto">{artist}</div> : null}
        {meta.length ? <div className="gk-song-meta">{meta.map((m, i) => <span key={i}>{i ? ' · ' : ''}{m}</span>)}</div> : null}
        {apple || spotify ? (
          <div className="gk-song-links">
            {apple ? <a href={apple} target="_blank" rel="noreferrer">Apple Music</a> : null}
            {spotify ? <a href={spotify} target="_blank" rel="noreferrer">Spotify</a> : null}
          </div>
        ) : null}
      </div>
      {translated || noted ? (
        <div className="gk-controls" style={{ marginTop: 20 }}>
          {translated ? <Segmented<View> value={view} onChange={setView} options={[
            { value: 'both', label: 'Both' }, { value: 'side', label: 'Side by side' },
            { value: 'original', label: original }, { value: 'translation', label: other }]} /> : null}
          {noted ? <Toggle label="Notes" value={notes} onChange={setNotes} /> : null}
        </div>
      ) : null}
      <div className={cx('gk-lyrics', view === 'side' && 'side')} style={{ marginTop: 28 }}>
        {(verses ?? []).map((v, i) => (
          <div key={i} className={cx('gk-verse', v.chorus && 'chorus')}>
            {v.label ? <div className="gk-verse-label" dir="auto">{v.label}</div> : null}
            {(v.lines ?? []).map((raw, j) => {
              const l = typeof raw === 'string' ? { text: raw } : raw ?? { text: '' }
              const showText = view !== 'translation' || !l.translation
              const showTr = !!l.translation && view !== 'original'
              return (
                <p key={j} className="gk-line" dir={view === 'side' ? 'ltr' : 'auto'}>
                  {showText ? <span dir="auto">{l.text}</span> : null}
                  {showTr ? <span className="gk-line-tr" dir="auto">{l.translation}</span> : null}
                  {notes && l.note ? <span className="gk-line-note" dir="auto">{l.note}</span> : null}
                </p>
              )
            })}
          </div>
        ))}
      </div>
      {about ? <div style={{ marginTop: 40 }}><Callout lead="About the song">{about}</Callout></div> : null}
    </>
  )
}

// The names a page can use without importing anything.
export const KIT = {
  Page, Section, TableOfContents, Text, Callout, Quote, BulletList, ProsCons, NumberedList, Steps, Checklist, Rows, Properties,
  Status, Metrics, Table, Segmented, Bars, Columns, ColumnSeries, LineChart, Scatter, Pie, StackedBars, Heatmap, CalendarHeatmap,
  Matrix2x2, Venn, Diagram, DayView, WeekView, MonthView, LinkCards, Avatar, AvatarStack, Grid, CodeBlock, Equation, Frac, Divider,
  Input, Select, Toggle, Button, Checkbox, Lyrics, useGrokTheme, useTheme, theme,
  useState, useMemo, useEffect, useRef,
}
