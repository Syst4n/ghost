import type { Attachment } from '../types'

/** What a file is, as far as its card and the way it opens are concerned. Shared by desktop and phone. */
export type FileKind = 'image' | 'page' | 'pdf' | 'audio' | 'video' | 'data' | 'text' | 'file'

const EXT_MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  pdf: 'application/pdf', md: 'text/markdown', txt: 'text/plain', json: 'application/json', csv: 'text/csv',
  html: 'text/html', htm: 'text/html', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm',
}

export const extOf = (name: string) => (/\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1] ?? '').toLowerCase()
export const baseName = (path: string) => path.split(/[\\/]/).pop() || path
export const mimeOf = (name: string) => EXT_MIME[extOf(name)] ?? 'application/octet-stream'
/** A bot's page shows under its title, not its file name: "card-statement.page.json" -> "Card statement". */
export const pageFileTitle = (name: string) => {
  const base = name.replace(/\.page\.(json|[jt]sx)$|\.html?$/i, '').replace(/[-_]+/g, ' ').trim()
  return base ? base[0]!.toUpperCase() + base.slice(1) : 'Page'
}

export function fileKind(name: string, mime = ''): FileKind {
  const ext = extOf(name)
  if (mime.startsWith('image/') || /^(png|jpe?g|gif|webp|svg)$/.test(ext)) return 'image'
  if (/^(html?|md)$/.test(ext) || /\.page\.(json|[jt]sx)$/i.test(name)) return 'page'
  // A PDF saved without ".pdf" in its name (from Drive or the phone) still is one: trust its type.
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf'
  if (mime.startsWith('audio/') || /^(mp3|wav|m4a|ogg)$/.test(ext)) return 'audio'
  if (mime.startsWith('video/') || /^(mp4|webm|mov)$/.test(ext)) return 'video'
  if (/^(csv|json|xlsx?|tsv)$/.test(ext)) return 'data'
  if (/^(txt|log)$/.test(ext) || mime.startsWith('text/')) return 'text'
  return 'file'
}

/**
 * Which document icon a file gets (components/DocIcon on the PC, mobile/src/components/DocIcon on the iPhone):
 * a grey page with a colored band, like Grok's file cards. The same file gets the same icon everywhere.
 */
export type DocIconKind = 'pdf' | 'zip' | 'sheet' | 'doc' | 'slides' | 'text' | 'code' | 'audio' | 'video' | 'page' | 'file'
export function docIconKind(name: string, mime = ''): DocIconKind {
  const ext = extOf(name)
  const kind = fileKind(name, mime)
  if (kind === 'pdf') return 'pdf'
  if (kind === 'page') return 'page'
  if (/^(zip|rar|7z|tar|gz|tgz|bz2|xz)$/.test(ext) || /zip|compressed|x-7z|x-rar|x-tar|gzip/.test(mime)) return 'zip'
  if (/^(xlsx?|csv|tsv|numbers|ods)$/.test(ext) || /spreadsheet|ms-excel|text\/csv/.test(mime)) return 'sheet'
  if (/^(docx?|rtf|odt|pages)$/.test(ext) || /wordprocessing|msword|rtf/.test(mime)) return 'doc'
  if (/^(pptx?|key|odp)$/.test(ext) || /presentation|powerpoint/.test(mime)) return 'slides'
  if (/^(py|js|ts|tsx|jsx|json|ya?ml|toml|ps1|sh|bat|cmd|css|xml|sql|rs|go|java|c|cpp|h|cs)$/.test(ext)) return 'code'
  if (kind === 'audio') return 'audio'
  if (kind === 'video') return 'video'
  if (kind === 'text') return 'text'
  return 'file'
}

const KIND_LABEL: Record<FileKind, string> ={ image: 'Image', page: 'Page', pdf: 'PDF', audio: 'Audio', video: 'Video', data: 'Data', text: 'Text', file: 'File' }

export function prettySize(bytes?: number): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

/** "PDF · 1.2 MB" style line under a file name. */
export function fileSubtitle(name: string, mime?: string, size?: number): string {
  const kind = fileKind(name, mime)
  const ext = extOf(name).toUpperCase()
  const label = kind === 'page' || kind === 'pdf' || !ext ? KIND_LABEL[kind] : `${KIND_LABEL[kind]} · ${ext}`
  const s = prettySize(size)
  return s ? `${label} · ${s}` : label
}

/**
 * A file the user sent is stored by the hub as "<16 hex id>-<name>". Hermes writes the stored path back
 * into the transcript ("@file:…" or "[User attached image: …]"), so the card can be rebuilt on reload.
 */
/**
 * Whether a file a bot named really is on the PC. the default bot (a local model) once answered "your song is ready" with
 * a path that didn't exist, after his downloads failed (2026-11-21); the card now says so instead of looking fine.
 * Only files on the PC (`/api/file?path=`) are checked; true = missing or empty.
 */
const missingCache = new Map<string, Promise<boolean>>()
export function fileMissing(url: string): Promise<boolean> {
  if (!/\/api\/file\?/.test(url)) return Promise.resolve(false)
  let hit = missingCache.get(url)
  if (!hit) {
    hit = fetch(url, { method: 'HEAD' })
      .then((r) => r.status === 404 || r.headers.get('content-length') === '0')
      .catch(() => false)
    missingCache.set(url, hit)
  }
  return hit
}

/** A reply quoting a file ("📎 report.pdf", "📄 page.html"): the file's name, so the quote can show its icon. */
export function fileQuote(snippet: string): string | null {
  const m = /^(?:\u{1F4CE}|\u{1F4C4})️?\s+(.+\.[A-Za-z0-9]{1,8})\s*$/u.exec(snippet.trim())
  return m ? m[1]! : null
}

/** The upload id in a hub file address ("/api/upload/<id>…"), to look up the file's real type. */
export const uploadIdOf = (url: string) => /\/api\/upload\/([0-9a-f]{16})/.exec(url)?.[1] ?? ''

export function uploadRef(ref: string): Attachment | null {
  const m = /^([0-9a-f]{16})-(.+)$/.exec(baseName(ref.trim()))
  if (!m) return null
  return { id: m[1], name: m[2], mime: mimeOf(m[2]), size: 0, url: `/api/upload/${m[1]}` }
}

// Every kind of file a bot shares becomes a card (24 Nov 2026: a zipped folder showed only as a path). A Windows or
// home-folder path ("C:\\...\\Personal.zip", "~/report.docx") takes any extension; a bare "/..." path keeps to known
// file types, because "/api/chat.send" or "/v1.2" in a sentence are not files.
const ANY_EXT = '[A-Za-z0-9]{1,8}'
const EXTS = 'png|jpe?g|gif|webp|svg|heic|bmp|tiff?|pdf|md|html?|csv|tsv|txt|log|json|xml|ya?ml|tsx|jsx|mp3|m4a|wav|aac|flac|ogg|' +
  'mp4|mov|webm|mkv|avi|zip|rar|7z|tar|gz|tgz|docx?|xlsx?|pptx?|rtf|odt|ods|odp|key|pages|numbers|epub|ics|vcf|eml|py|js|ts|sh|ps1'
// A drive letter right after another letter is part of a word or a web address ("https://"), not a path.
const WIN_ROOT = String.raw`(?:(?<![A-Za-z])[A-Za-z]:[\\/]|~[\\/])`
const NIX_ROOT = String.raw`(?<![:/\w])\/(?!\/)`
const NOT_IN_PATH = String.raw`[^\s"'` + '`' + String.raw`<>|*?()\[\]]+`
// A path with no spaces, anywhere in a sentence. The extension must end the path (no letters, digits or dots after).
const PATH = new RegExp(String.raw`${WIN_ROOT}${NOT_IN_PATH}\.${ANY_EXT}(?!\w|\.\w)|${NIX_ROOT}${NOT_IN_PATH}\.(?:${EXTS})\b`, 'gi')
// Windows paths often have spaces ("Shift summary.pdf", "OneDrive\Desktop folder"): accept them when the path is
// wrapped in quotes or backticks, or runs from a drive letter to the end of its line.
const QUOTED = new RegExp('[`"]' + String.raw`(${WIN_ROOT}[^` + '`' + String.raw`"<>|*?\r\n]+?\.${ANY_EXT}|${NIX_ROOT}[^` + '`' + String.raw`"<>|*?\r\n]+?\.(?:${EXTS}))` + '[`"]', 'gi')
const TO_EOL = new RegExp(String.raw`(?:^|[\s:(])([A-Za-z]:[\\/](?:(?![A-Za-z]:[\\/])[^<>|*?"` + '`' + String.raw`\r\n])+?\.${ANY_EXT})[ \t.)]*$`, 'gim')
const MD_IMAGE = /!\[[^\]]*\]\(([^)\s]+)\)/g

/** Local files a bot mentions in a reply (reports, pages, exports), in order, without the ones already shown as inline images. */
export function filesInText(text: string): string[] {
  if (!text || !/[\\/]/.test(text)) return []
  const inline = new Set<string>()
  for (const m of text.matchAll(MD_IMAGE)) inline.add(m[1])
  const found: { at: number; end: number; path: string }[] = []
  const add = (at: number, path: string) => {
    const end = at + path.length
    // a path that is part of a web address is a link, not a local file
    const before = text.slice(Math.max(0, at - 80), at)
    if (/https?:\/\/[^\s]*$/i.test(before)) return
    // the shorter, space-free match inside a longer path is the same file
    if (found.some((f) => at < f.end && end > f.at)) return
    found.push({ at, end, path })
  }
  for (const m of text.matchAll(QUOTED)) add((m.index ?? 0) + m[0].indexOf(m[1]), m[1])
  for (const m of text.matchAll(TO_EOL)) add((m.index ?? 0) + m[0].indexOf(m[1]), m[1])
  for (const m of text.matchAll(PATH)) add(m.index ?? 0, m[0])
  const out: string[] = []
  for (const f of found.sort((a, b) => a.at - b.at)) if (!inline.has(f.path) && !out.includes(f.path)) out.push(f.path)
  return out.slice(0, 8)
}

/** File paths shortened to the file's name ("C:\\Users\\...\\Passport.pdf" -> "Passport.pdf"), for one-line quotes. */
export function shortPaths(text: string): string {
  let out = text
  for (const path of filesInText(text)) out = out.split(path).join(baseName(path))
  return out
}

/** The reply without lines that only name a file the chat already shows as a card or picture
 *  ("C:\\...\\burj.jpg", "`/home/x/report.pdf`", "- File: C:\\x.pdf"), so a picture comes alone. */
export function withoutFileLines(text: string): string {
  if (!text || !/[\\/]/.test(text)) return text
  const files = filesInText(text)
  if (!files.length) return text
  const kept = text.split('\n').filter((line) => {
    let rest = line
    for (const f of files) rest = rest.split(f).join('')
    if (rest === line) return true
    // Only a path, with at most a bullet, quotes, a short label like "Saved to:" and punctuation around it.
    return !/^[\s>*•-]*(?:[A-Za-z ]{0,20}:)?[\s"'`*_()\[\].,:-]*$/.test(rest)
  })
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** The same hub file as a download (saved under its own name instead of shown). Other URLs are returned as they are. */
export function downloadUrl(url: string): string {
  if (!/\/api\/(file|upload\/)/.test(url)) return url
  return `${url}${url.includes('?') ? '&' : '?'}download=1`
}

/** A file name for a hub or web URL: the `path` it points at on the PC, else the last part of the address. */
export function nameFromUrl(url: string, fallback = 'picture.jpg'): string {
  try {
    const u = new URL(url, 'http://x')
    const path = u.searchParams.get('path')
    const last = (path ?? u.pathname).split(/[\\/]/).pop()
    return last && /\./.test(last) ? decodeURIComponent(last) : fallback
  } catch {
    return fallback
  }
}

/** Save a file the bot sent: the PC app and the browser keep it in Downloads. */
export function downloadFile(file: { url: string; name: string }): void {
  const a = document.createElement('a')
  a.href = downloadUrl(file.url)
  a.download = file.name
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/**
 * Pasting or sending a very long text (Owner, 24 Nov): it goes to the bot as a Markdown file instead of a wall of text
 * in the chat. The bot reads the file like any other; the chat shows a file card.
 */
export const LONG_TEXT = 2000
export const LONG_LINES = 40
/** A paste this big goes in as a Markdown file card, not a wall of text in the box (which froze/crashed the app).
 *  Catches both a lot of characters and a lot of lines (a long prompt is often many short lines under 2000 chars). */
export const isLongText = (text: string) => {
  const t = text.trim()
  return t.length >= LONG_TEXT || t.split(/\r\n|\r|\n/).length >= LONG_LINES
}
export function pastedTextName(text: string, when = new Date()): string {
  const title = /^\s*#{1,3}\s+(.+)$/m.exec(text)?.[1] ?? ''
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
  const stamp = `${when.getFullYear()}${String(when.getMonth() + 1).padStart(2, '0')}${String(when.getDate()).padStart(2, '0')}-${String(when.getHours()).padStart(2, '0')}${String(when.getMinutes()).padStart(2, '0')}${String(when.getSeconds()).padStart(2, '0')}`
  return `${slug || 'pasted-text'}-${stamp}.md`
}
