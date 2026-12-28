/**
 * Pages, the way Grok Bot makes them (studied 2026-11-22): a page is not a web page the bot hand-writes. The bot writes
 * a small source made of ready components (headings, text, stat tiles, bar rows, tables, callouts) and the app draws
 * them with its own native parts, so every page has the same look, works offline on the phone and stays editable.
 * Grok's source is a TSX file of components rendered in a web view; ours is a JSON file of the same blocks drawn by
 * native components on the iPhone (mobile/src/components/PageDoc.tsx) and React on the PC (components/PageDoc.tsx).
 *
 * File: `<name>.page.json` in the bot's pages folder. The bot changes the page by rewriting the same file; the open
 * page and its chat card follow. Old HTML pages still open as before.
 */

export type Tone = 'default' | 'good' | 'bad' | 'warn' | 'info' | 'muted'

export type PageBlock =
  | { type: 'heading'; text: string }
  | { type: 'text'; text: string }
  | { type: 'stats'; items: { value: string; label: string; note?: string; tone?: Tone }[] }
  | { type: 'bars'; title?: string; items: { label: string; value: number; max?: number; display?: string; note?: string; tone?: Tone }[] }
  | { type: 'table'; title?: string; columns: string[]; rows: string[][]; align?: ('left' | 'right' | 'center')[] }
  | { type: 'callout'; tone?: Tone; title?: string; text: string }
  | { type: 'list'; items: string[]; ordered?: boolean }
  | { type: 'checklist'; items: { text: string; done?: boolean }[] }
  | { type: 'links'; items: { label: string; url: string; note?: string }[] }
  | { type: 'image'; url: string; caption?: string }
  | { type: 'divider' }

export interface PageDoc {
  title: string
  intro?: string
  updated?: string
  blocks: PageBlock[]
}

/** "statement.page.json" is a page; plain ".json" stays a data file. */
export const isPageDoc = (name: string) => /\.page\.json$/i.test(name)
/**
 * "budget.page.tsx": a page written the way Grok Bot writes them (Owner's page guide, 2026-11-22): one React file with
 * Tailwind, recharts and lucide-react, data inside. The hub's /api/page/view wraps it in the page runtime, so it is
 * shown in a frame (PC) or web view (iPhone) from that address instead of the file itself.
 */
export const isPageApp = (name: string) => /\.page\.[jt]sx$/i.test(name)
/** Any page a bot made: a React page, a block page or an older HTML page. */
export const isPageFile = (name: string) => isPageApp(name) || isPageDoc(name) || /\.html?$/i.test(name)
/** The address that draws a React page: the same file address, through /api/page/view. */
export const pageViewUrl = (fileUrl: string) => fileUrl.replace('/api/file?', '/api/page/view?')
/** A React page's title, read from its source (`<Page title="November budget">`), for the card before it is opened. Only the
 *  page's own title counts: a `title=` further down is a tooltip or a list row, often a template (27 Dec 2026: the Money
 *  page was called "${i.full || i.label}: ..."). undefined = the file's name is used. */
export const pageAppTitle = (source: string) => {
  const own = /<Page\b[^<]*?\btitle\s*=\s*(?:\{\s*)?(["'`])((?:(?!\1)[^\n\\]|\\.){1,160})\1/.exec(source)?.[2]
  const named = own ?? (/<Page\b[^<]*?\btitle\s*=\s*\{\s*(?:[\w$]+\.)*title\s*\}/.test(source)
    ? /\btitle["']?\s*[=:]\s*(["'`])((?:(?!\1)[^\n\\]|\\.){1,160})\1/.exec(source)?.[2] : undefined)
  const direct = named?.replace(/\\(.)/g, '$1').trim()
  if (direct && !direct.includes('${')) return direct
  // Older generated lyrics pages used `<Page title={SONG.song}>` with a JSON `SONG` object above it.
  if (/<Lyrics\b/.test(source)) {
    const song = /"song"\s*:\s*"([^"\n]{1,120})"/.exec(source)?.[1]?.trim()
    const artist = /"artist"\s*:\s*"([^"\n]{1,120})"/.exec(source)?.[1]?.trim()
    if (artist && song) return `${artist} - ${song}`
    if (song) return song
  }
  return /<h1[^>]*>\s*([^<{]{1,120})</.exec(source)?.[1]?.trim()
}

const ALIAS: Record<string, PageBlock['type']> = {
  h1: 'heading', h2: 'heading', h3: 'heading', header: 'heading', section: 'heading', title: 'heading',
  p: 'text', paragraph: 'text', markdown: 'text', md: 'text',
  stat: 'stats', metrics: 'stats', metric: 'stats', kpis: 'stats', numbers: 'stats',
  bar: 'bars', progress: 'bars', chart: 'bars', breakdown: 'bars',
  note: 'callout', alert: 'callout', tip: 'callout', warning: 'callout',
  bullets: 'list', ul: 'list', ol: 'list', todo: 'checklist', tasks: 'checklist',
  hr: 'divider', separator: 'divider', link: 'links', photo: 'image', img: 'image',
}
const TONES = new Set<Tone>(['default', 'good', 'bad', 'warn', 'info', 'muted'])
const str = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '')
const tone = (v: unknown): Tone | undefined => (TONES.has(v as Tone) ? (v as Tone) : undefined)
const num = (v: unknown): number => {
  if (typeof v === 'number') return v
  const n = Number(str(v).replace(/[^\d.-]/g, ''))
  return Number.isFinite(n) ? n : 0
}
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : [])

function block(raw: any): PageBlock | null {
  if (!raw || typeof raw !== 'object') return typeof raw === 'string' && raw.trim() ? { type: 'text', text: raw } : null
  const t = str(raw.type).toLowerCase()
  const type = (ALIAS[t] ?? t) as PageBlock['type']
  switch (type) {
    case 'heading': return str(raw.text ?? raw.title) ? { type, text: str(raw.text ?? raw.title) } : null
    case 'text': return str(raw.text ?? raw.body ?? raw.markdown) ? { type, text: str(raw.text ?? raw.body ?? raw.markdown) } : null
    case 'stats': {
      const items = arr(raw.items ?? raw.stats).map((i) => ({ value: str(i?.value), label: str(i?.label), note: str(i?.note) || undefined, tone: tone(i?.tone) }))
        .filter((i) => i.value || i.label)
      return items.length ? { type, items } : null
    }
    case 'bars': {
      const items = arr(raw.items ?? raw.bars).map((i) => ({
        label: str(i?.label), value: num(i?.value), max: i?.max === undefined ? undefined : num(i.max),
        display: str(i?.display) || undefined, note: str(i?.note) || undefined, tone: tone(i?.tone),
      })).filter((i) => i.label)
      return items.length ? { type, title: str(raw.title) || undefined, items } : null
    }
    case 'table': {
      const columns = arr(raw.columns ?? raw.headers).map(str)
      const rows = arr(raw.rows).map((r) => (Array.isArray(r) ? r.map(str) : columns.map((c) => str(r?.[c]))))
      if (!columns.length && !rows.length) return null
      const align = arr(raw.align).map((a) => (a === 'right' || a === 'center' ? a : 'left')) as ('left' | 'right' | 'center')[]
      return { type, title: str(raw.title) || undefined, columns, rows, align: align.length ? align : undefined }
    }
    case 'callout': return str(raw.text ?? raw.body) ? { type, tone: tone(raw.tone) ?? (t === 'warning' ? 'warn' : undefined), title: str(raw.title) || undefined, text: str(raw.text ?? raw.body) } : null
    case 'list': {
      const items = arr(raw.items).map(str).filter(Boolean)
      return items.length ? { type, items, ordered: Boolean(raw.ordered) || t === 'ol' } : null
    }
    case 'checklist': {
      const items = arr(raw.items).map((i) => (typeof i === 'string' ? { text: i } : { text: str(i?.text ?? i?.label), done: Boolean(i?.done) })).filter((i) => i.text)
      return items.length ? { type, items } : null
    }
    case 'links': {
      const items = arr(raw.items ?? (raw.url ? [raw] : [])).map((i) => ({ label: str(i?.label ?? i?.title ?? i?.url), url: str(i?.url), note: str(i?.note) || undefined }))
        .filter((i) => /^https?:\/\//i.test(i.url))
      return items.length ? { type, items } : null
    }
    case 'image': return /^https?:\/\//i.test(str(raw.url)) ? { type, url: str(raw.url), caption: str(raw.caption) || undefined } : null
    case 'divider': return { type }
    default: return null
  }
}

/** The page from its file, forgiving about small slips (other block names, numbers as text). null = not a page. */
export function parsePage(text: string): PageDoc | null {
  let raw: any
  try { raw = JSON.parse(text) } catch { return null }
  if (!raw || typeof raw !== 'object') return null
  const blocks = arr(raw.blocks ?? raw.sections ?? raw.content).map(block).filter((b): b is PageBlock => Boolean(b))
  const title = str(raw.title).trim() || 'Page'
  return { title, intro: str(raw.intro ?? raw.subtitle ?? raw.summary) || undefined, updated: str(raw.updated) || undefined, blocks }
}

/** How full a bar is, 0..1: against its own max ("1 / 6" plans) or the biggest value in the list. */
export function barFill(item: { value: number; max?: number }, items: { value: number }[]): number {
  const top = item.max ?? Math.max(...items.map((i) => Math.abs(i.value)), 0)
  return top > 0 ? Math.max(0, Math.min(1, Math.abs(item.value) / top)) : 0
}

/** Numbers sit on the right of a table column, the way Grok's tables line them up. */
export const isNumberCell = (cell: string) => /^[-+]?[\d.,]+\s*(%|[A-Z]{3})?$/.test(cell.trim()) || /^(AED|USD|\$|€|£)\s?[\d.,]+$/.test(cell.trim())

export function columnAlign(table: { columns: string[]; rows: string[][]; align?: ('left' | 'right' | 'center')[] }, c: number): 'left' | 'right' | 'center' {
  if (table.align?.[c]) return table.align[c]!
  const cells = table.rows.map((r) => r[c] ?? '').filter(Boolean)
  return cells.length && cells.every(isNumberCell) ? 'right' : 'left'
}

export const TONE_COLOR: Record<Tone, string> = {
  default: '#1f8bff', good: '#34c759', bad: '#ff453a', warn: '#ff9f0a', info: '#1f8bff', muted: '#8e8e93',
}

export const LIGHT_TONE_COLOR: Record<Tone, string> = {
  default: '#175c9e', good: '#13683f', bad: '#ac1b2a', warn: '#784900', info: '#175c9e', muted: '#595959',
}

/** A plain-text copy of the page, for Share / Copy. */
export function pageText(page: PageDoc): string {
  const out = [page.title, page.intro ?? '']
  for (const b of page.blocks) {
    if (b.type === 'heading') out.push(`\n${b.text}`)
    else if (b.type === 'text' || b.type === 'callout') out.push(b.text)
    else if (b.type === 'stats') out.push(b.items.map((i) => `${i.label}: ${i.value}`).join('\n'))
    else if (b.type === 'bars') out.push(b.items.map((i) => `${i.label}: ${i.display ?? i.value}${i.note ? ` (${i.note})` : ''}`).join('\n'))
    else if (b.type === 'table') out.push([b.columns, ...b.rows].map((r) => r.join(' | ')).join('\n'))
    else if (b.type === 'list') out.push(b.items.map((i, n) => `${b.ordered ? `${n + 1}.` : '-'} ${i}`).join('\n'))
    else if (b.type === 'checklist') out.push(b.items.map((i) => `${i.done ? '[x]' : '[ ]'} ${i.text}`).join('\n'))
    else if (b.type === 'links') out.push(b.items.map((i) => `${i.label}: ${i.url}`).join('\n'))
  }
  return out.filter(Boolean).join('\n').trim()
}
