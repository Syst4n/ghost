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

/** "8s", "1m 26s", "1h 5m". */
export function workedFor(seconds: number): string {
  const s = Math.max(1, Math.round(seconds))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m${s % 60 ? ` ${s % 60}s` : ''}` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
}

const SPEAKS = new Set<Item['kind']>(['user', 'assistant', 'incoming'])

/** Marks the run of steps the bot is on now as live, and gives every finished run its time: from the message before
 *  it to the answer after it, or its own first and last step when one of those is missing. */
export function withWork<T extends AnyRow>(rows: T[], working: boolean): T[] {
  return rows.map((row, i) => {
    if (row.kind !== 'tools') return row
    const after = rows.slice(i + 1).filter((r) => r.kind !== 'status')
    const live = working && (after.length === 0 || (after.length === 1 && !!after[0]!.streaming && !isAnswering(after[0])))
    if (live) return { ...row, live: true }
    const own = (row as unknown as WorkRow).tools.map((t) => t.ts).filter((t): t is number => typeof t === 'number')
    const before = rows.slice(0, i).reverse().find((r) => SPEAKS.has(r.kind as Item['kind']))?.ts
    const next = after[0] && SPEAKS.has(after[0].kind as Item['kind']) && after[0].kind !== 'user' ? after[0].ts : undefined
    const from = before ?? (own.length ? Math.min(...own) : undefined)
    const to = next ?? (own.length ? Math.max(...own) : undefined)
    const took = from !== undefined && to !== undefined && to - from >= 1 ? to - from : undefined
    return { ...row, took }
  })
}

/** The space between two rows (KHA-155): a new question stands clear of the answer before it, an answer a little
 *  below its question, and the parts of one answer closer together. */
export function gapBetween(above: { kind: string } | undefined, below: { kind: string } | undefined): number {
  if (below?.kind === 'user') return above?.kind === 'user' ? 8 : 28
  if (above?.kind === 'user') return 20
  return above?.kind === 'tools' || below?.kind === 'tools' ? 14 : 12
}

/** How much of a long question stays in view above its answer. */
const QUESTION_SEEN = 150

/** The empty room under the newest question that lets it sit at the top of the chat while its answer fills the space
 *  below (KHA-157, as in ChatGPT). `top` is where the question should land on the screen; a long question goes further
 *  up so its answer still has room. Shrinks as the answer grows, so the chat stands still, and is 0 once it is long. */
export function roomBelow({ screen, content, y, height, top }: { screen: number; content: number; y: number; height: number; top: number }): number {
  return Math.max(0, Math.round(screen - (content - (y + Math.max(0, height - QUESTION_SEEN) - top))))
}

/** Which row a chat opens at: the newest rows that surely fill the screen, and no more. Drawing three screens of older
 *  rows first is what made a tapped bot wait; they go in once the chat stands still (KHA-154). Heights are guessed on
 *  the low side, so a short chat never leaves an empty top. */
export function firstRow(rows: { kind: string; text?: string }[], screen: number): number {
  let height = 0
  for (let i = rows.length - 1; i >= 0; i--) {
    const lines = (rows[i]!.text ?? '').split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 52)), 0)
    height += Math.min(lines * 20, 900) + 14
    if (height > screen * 1.15) return i
  }
  return 0
}
