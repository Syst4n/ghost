/** Bot names written in a reply ("Gandalf handles…") become tags, as in the reference. Shared by PC and iPhone.
 *  Only exact, capitalised names as whole words; never inside code, links or URLs. */
import type { Bot } from '../types'

const SKIP = /(```[\s\S]*?```|`[^`\n]*`|\[[^\]]*\]\([^)]*\)|https?:\/\/\S+|[A-Za-z]:\\[^\s]*)/g

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function linkBotNames(text: string, bots: Pick<Bot, 'name' | 'profile'>[]): string {
  const named = bots.filter((b) => b.name && b.name.length >= 3 && /^\p{Lu}/u.test(b.name))
  if (!named.length) return text
  const byName = new Map(named.map((b) => [b.name, b.profile]))
  const re = new RegExp(`(?<![@\\p{L}\\p{N}_/\\\\-])(${named.map((b) => escape(b.name)).sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}\\p{N}_-])`, 'gu')
  let out = ''
  let last = 0
  for (const m of text.matchAll(SKIP)) {
    out += text.slice(last, m.index).replace(re, (name) => `[${name}](bot:${byName.get(name)})`)
    out += m[0]
    last = (m.index ?? 0) + m[0].length
  }
  return out + text.slice(last).replace(re, (name) => `[${name}](bot:${byName.get(name)})`)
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
