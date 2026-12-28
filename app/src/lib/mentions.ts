/** Bot tags in text. A tag is an explicit "@name" that matches a bot's name or profile id exactly (any capitals).
 *  Plain words never become tags: "Ghost Bot" (the app) and "ghost" in a sentence stay plain text, because Ghost is also a
 *  bot's name. Shared by PC and iPhone for replies, your own messages and the Canvas text. Never inside code, links or URLs. */
import type { Bot } from '../types'

const SKIP = /(```[\s\S]*?```|`[^`\n]*`|\[[^\]]*\]\([^)]*\)|https?:\/\/\S+|[A-Za-z]:\\[^\s]*)/g

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export type TagPart = string | { profile: string; label: string }

/** What a "@name" can mean: each bot's name and profile id (lower case), plus Hermes' own name for the default bot. */
function tagTable(bots: Pick<Bot, 'name' | 'profile'>[]): Map<string, string> {
  const table = new Map<string, string>()
  for (const b of bots) {
    if (b.profile) table.set(b.profile.toLowerCase(), b.profile)
    if (b.name) table.set(b.name.toLowerCase(), b.profile)
  }
  if (bots.some((b) => b.profile === 'default') && !table.has('hermes')) table.set('hermes', 'default')
  return table
}

/** The "@" must start a word (not an e-mail or a path), the name must be exact and end there ("@Ghost-Bot" and "@ghost.com" are
 *  something else, "@Ghost." and "@Ghost's" are the bot). */
function tagPattern(table: Map<string, string>): RegExp | null {
  const names = [...table.keys()].filter(Boolean).sort((a, b) => b.length - a.length)
  if (!names.length) return null
  return new RegExp(`(?<![\\p{L}\\p{N}_@/\\\\.-])@(${names.map(escape).join('|')})(?![\\p{L}\\p{N}_]|[-.][\\p{L}\\p{N}_])`, 'giu')
}

function replaceTags(text: string, bots: Pick<Bot, 'name' | 'profile'>[], make: (profile: string, label: string) => string): string {
  const table = tagTable(bots)
  const re = tagPattern(table)
  if (!re || !text.includes('@')) return text
  const swap = (s: string) => s.replace(re, (m, name: string) => make(table.get(name.toLowerCase())!, m))
  let out = ''
  let last = 0
  for (const m of text.matchAll(SKIP)) {
    out += swap(text.slice(last, m.index)) + m[0]
    last = (m.index ?? 0) + m[0].length
  }
  return out + swap(text.slice(last))
}

/** Markdown for a reply: every explicit "@bot" becomes `[@bot](bot:profile)`, which the apps draw as the bot's chip. */
export function linkBotTags(text: string, bots: Pick<Bot, 'name' | 'profile'>[]): string {
  return replaceTags(text, bots, (profile, label) => `[${label}](bot:${profile})`)
}

/** Plain text split into text and tags, for your own messages (not markdown). */
export function splitBotTags(text: string, bots: Pick<Bot, 'name' | 'profile'>[]): TagPart[] {
  const mark = '\u0000'
  const found: { profile: string; label: string }[] = []
  const marked = replaceTags(text, bots, (profile, label) => { found.push({ profile, label }); return `${mark}${found.length - 1}${mark}` })
  if (!found.length) return text ? [text] : []
  const out: TagPart[] = []
  marked.split(mark).forEach((piece, i) => {
    if (i % 2) out.push(found[Number(piece)]!)
    else if (piece) out.push(piece)
  })
  return out
}

/** Words after a name at the start of a sentence that mean it is the plain word, not the bot ("Hope this helps"). */
const NOT_A_NAME_AFTER = /^\s+(?:this|that|these|those|you|it|we|i|so|to|for|is|was)\b/i

/**
 * A bot's name written plainly in a reply ("Onyx", "Lumen" in a table) shows the bot's logo beside it (Owner, 20 Dec
 * 2026). Markdown: `[Onyx](botname:onyx)`; the apps draw the logo and keep the words' own colour and weight.
 * Exact name and capitals only, so "hope" or "the onyx" stay words; never "Ghost Bot" or "Ghost Hub" (the app), never inside code,
 * links or URLs, and an explicit "@name" stays a tag (run after linkBotTags).
 */
export function linkBotNames(text: string, bots: Pick<Bot, 'name' | 'profile'>[]): string {
  const table = new Map<string, string>()
  for (const b of bots) if (b.name && b.name.trim().length >= 3) table.set(b.name.trim(), b.profile)
  const names = [...table.keys()].sort((a, b) => b.length - a.length)
  if (!names.length) return text
  const re = new RegExp(`(?<![\\p{L}\\p{N}_@/\\\\.\\-#[])(${names.map(escape).join('|')})(?![\\p{L}\\p{N}_]|[-.][\\p{L}\\p{N}_]|\\s+(?:Bot|Hub)\\b|\\]\\()`, 'gu')
  const swap = (piece: string) => piece.replace(re, (m: string, name: string, at: number) => {
    const before = piece.slice(0, at)
    const opens = /(?:^|[.!?:|]\s*|\n)\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|__)?$/.test(before)
    if (opens && NOT_A_NAME_AFTER.test(piece.slice(at + m.length))) return m
    return `[${m}](botname:${table.get(name)})`
  })
  let out = ''
  let last = 0
  for (const m of text.matchAll(SKIP)) {
    out += swap(text.slice(last, m.index)) + m[0]
    last = (m.index ?? 0) + m[0].length
  }
  return out + swap(text.slice(last))
}

export type Network = 'ig' | 'x' | 'tt' | 'yt'
const NETWORKS: [Network, RegExp][] = [
  ['ig', /instagram|\binsta\b|\breels?\b/i],
  ['tt', /tiktok/i],
  ['x', /twitter|\bx\.com\b|\btweets?\b/i],
  ['yt', /youtube|youtu\.be/i],
]
export const PROFILE_URL: Record<Network, (h: string) => string> = {
  ig: (h) => `https://www.instagram.com/${h}/`,
  tt: (h) => `https://www.tiktok.com/@${h}`,
  x: (h) => `https://x.com/${h}`,
  yt: (h) => `https://www.youtube.com/@${h}`,
}

/** Which network a reply is talking about, when it names exactly one (so "@name" can link to that profile). */
export function networkOf(text: string): Network | null {
  const found = NETWORKS.filter(([, re]) => re.test(text)).map(([n]) => n)
  return found.length === 1 ? found[0]! : null
}

/** "@tonistelk" in a reply about Instagram (or TikTok, X, YouTube) becomes a handle chip linking to the profile.
 *  Run after bot mentions are linked, so bots keep their own tags. */
export function linkHandles(text: string): string {
  const net = networkOf(text)
  if (!net) return text
  const re = /(^|[\s(“"'])@([A-Za-z0-9_](?:[A-Za-z0-9_.]{0,28}[A-Za-z0-9_])?)/g
  let out = ''
  let last = 0
  const swap = (s: string) => s.replace(re, (_m, pre: string, h: string) => `${pre}[@${h}](handle:${net}:${h})`)
  for (const m of text.matchAll(SKIP)) {
    out += swap(text.slice(last, m.index))
    out += m[0]
    last = (m.index ?? 0) + m[0].length
  }
  return out + swap(text.slice(last))
}

/** `handle:ig:name` → the profile page, or null for any other link. */
export function handleTarget(href: string): { net: Network; handle: string; url: string } | null {
  const m = /^handle:(ig|x|tt|yt):(.+)$/.exec(href)
  if (!m) return null
  const net = m[1] as Network
  return { net, handle: m[2]!, url: PROFILE_URL[net](m[2]!) }
}
