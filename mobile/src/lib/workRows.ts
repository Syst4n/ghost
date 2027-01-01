/**
 * How a turn's work shows in the phone's chat (KHA-154, Owner 24 Dec 2026, "I want this first message that he sends,
 * then it disappears"): while the bot works, its latest line ("I'll check Willys' prices") reads like an answer; once
 * the answer comes, the line and the steps fold into one "Worked for 8s" row. Pure, tested in plain Node.
 */
import type { Item, ToolItem } from '@shared/types'

export interface WorkRow { kind: 'tools'; id: string; tools: ToolItem[]; live?: boolean; took?: number }
type AnyRow = { kind: string; id: string; ts?: number; text?: string; streaming?: boolean }

const FIRST_LINE_MAX = 160

/** A text still being written that is clearly the answer, not one more "I'll look at…" line before the next step. */
export function isAnswering(row: { kind: string; streaming?: boolean; text?: string } | undefined): boolean {
  if (row?.kind !== 'assistant' || !row.streaming) return false
  const text = (row.text ?? '').trim()
  return text.length > FIRST_LINE_MAX || text.includes('\n')
}

/** Your message waits a second for one more before it goes to the bot. "Thinking" comes with the message, not after that
 *  second: the chat went down for your message and again for the word (Owner, 30 Dec 2026). */
export function justSent(items: Item[], now = Date.now()): boolean {
  const last = items[items.length - 1]
  return last?.kind === 'user' && !!last.pending && last.ts !== undefined && now - last.ts * 1000 < 10_000
}

/** "8s", "1m 26s", "1h 5m". */
export function workedFor(seconds: number): string {
  const s = Math.max(1, Math.round(seconds))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m${s % 60 ? ` ${s % 60}s` : ''}` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
}

/** Only the question starts a turn's clock. groupSteps promotes the first progress
 *  line to a bubble, so use its original id to distinguish it from a final reply. */
export function withWork<T extends AnyRow>(rows: T[], working: boolean, source: Item[] = []): T[] {
  const progress = new Set<string>()
  for (const item of source) {
    if (item.kind === 'assistant' && item.interim) progress.add(item.id)
  }
  let asked: number | undefined
  let end = rows.length
  while (end && rows[end - 1]?.kind === 'status') end--
  return rows.map((row, i) => {
    if (row.kind !== 'tools') {
      if (row.kind === 'user') asked = row.ts
      else if (row.kind !== 'status' && !(row.kind === 'assistant' && progress.has(row.id))) asked = undefined
      return row
    }
    const before = asked
    asked = undefined
    let j = i + 1
    while (j < end && rows[j]?.kind === 'status') j++
    const next = rows[j]
    if (working && (j >= end || (j === end - 1 && next?.streaming && !isAnswering(next)))) return { ...row, live: true }
    const own = (row as unknown as WorkRow).tools.map((t) => t.ts).filter((t): t is number => typeof t === 'number')
    const from = before ?? (own.length ? Math.min(...own) : undefined)
    const reply = next?.kind === 'assistant' && !progress.has(next.id) ? next.ts : undefined
    const to = reply ?? (own.length ? Math.max(...own) : undefined)
    const took = from !== undefined && to !== undefined && to - from >= 1 ? to - from : undefined
    return { ...row, took }
  })
}

/** The space between two rows (KHA-155): a new question stands clear of the answer before it, an answer a little
 *  below its question, and the parts of one answer closer together. */
export function gapBetween(above: { kind: string } | undefined, below: { kind: string; quiet?: boolean } | undefined): number {
  // A status without words is not there to the eye: the chat went up and down as it came and went (30 Dec 2026).
  if (below?.kind === 'status' && below.quiet) return 0
  if (below?.kind === 'user') return above?.kind === 'user' ? 8 : 28
  if (above?.kind === 'user') return 20
  return above?.kind === 'tools' || below?.kind === 'tools' ? 14 : 12
}

/** Which row a chat opens at: the newest rows that surely fill the screen, and no more. Drawing three screens of older
 *  rows first is what made a tapped bot wait; they go in once the chat stands still (KHA-154). Heights are guessed on
 *  the low side, so a short chat never leaves an empty top. */
export function firstRow(rows: { kind: string; text?: string }[], screen: number, screens = 1.15): number {
  let height = 0
  for (let i = rows.length - 1; i >= 0; i--) {
    const lines = (rows[i]!.text ?? '').split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 52)), 0)
    height += Math.min(lines * 20, 900) + 14
    if (height > screen * screens) return i
  }
  return 0
}

/** Where the drawn part starts after about four more screens of older rows go in above it. One go: each time rows go in
 *  the phone has to put the chat back in its place, and three in a row flashed (Owner, 30 Dec 2026). */
export function olderStart(rows: { kind: string; text?: string }[], start: number, screen: number): number {
  return start > 0 ? firstRow(rows.slice(0, start), screen, 4) : 0
}

type KeptRow = { kind: string; id: string; tools?: { id: string }[] }
/** Where the drawn part of a chat starts now: at the row it started with, or the first one drawn before that is still
 *  there (-1: none is). An older page can join its last steps with the first row's, which gives that row another id;
 *  the chat then fell back to its newest few messages under Owner's finger (30 Dec 2026). */
export function keptStart(rows: KeptRow[], from: string, shown: KeptRow[]): number {
  const same = rows.findIndex((r) => r.id === from)
  if (same >= 0) return same
  const at = new Map<string, number>()
  rows.forEach((r, i) => { at.set(r.id, i); for (const t of r.tools ?? []) at.set(`step ${t.id}`, i) })
  for (const r of shown) {
    const found = at.get(r.id) ?? (r.tools?.[0] ? at.get(`step ${r.tools[0].id}`) : undefined)
    if (found !== undefined) return found
  }
  return -1
}

/** Does an opening chat stand at its newest message? `content` is the measured height of the rows, `room` what lies under
 *  them (message box and dock), `window` the phone's screen; `y`, `inset` and `screen` come from the last scroll event. */
export function standsAtEnd(p: { content: number; room: number; window: number; y: number; inset: number; screen: number }): boolean {
  if (p.content <= 0) return false // not measured yet, which is not the same as short
  if (p.content + p.room <= p.window) return true // nothing to scroll, so iOS says nothing
  if (p.screen <= 0) return false
  return Math.abs(Math.max(0, p.content + p.inset - p.screen) - p.y) < 2
}
