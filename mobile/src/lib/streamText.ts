/**
 * The bot's answer as it is written (KHA-154): the words come in at an even pace and fade in, however unevenly the PC
 * sends them, and half-written Markdown never shows its marks. Pure helpers, tested in plain Node.
 */

/** How often the text on screen moves on. */
export const TICK_MS = 50
/** The newest words' strength, newest last: each tick moves a piece one step towards full. */
export const FADE_STEPS = [0.72, 0.46, 0.2]

/** How many letters to show next, given what is shown and what has arrived. A backlog is caught up in about half a
 *  second; the pace never drops under a readable trickle. `ended`: nothing more comes, so finish sooner. */
export function nextShown(shown: number, total: number, ended = false): number {
  if (shown >= total) return total
  return Math.min(total, shown + Math.max(3, Math.ceil((total - shown) / (ended ? 5 : 9))))
}

/** Where a cut at `at` may fall: never inside an emoji or another two-part letter. */
export function safeCut(text: string, at: number): number {
  const code = text.charCodeAt(at - 1)
  return at > 0 && at < text.length && code >= 0xd800 && code <= 0xdbff ? at + 1 : at
}

const HIDDEN_FENCE = /(?:^|\n)[ \t]*```(?:choices|draft|map|music|product)\b[^\n]*(?:\n(?![ \t]*```)[^\n]*)*$/i

/** Text cut off anywhere, made safe to draw: open bold and code marks are closed, a half link shows its words only,
 *  and a block that becomes buttons or a card at the end stays out of sight until then. */
export function tidyPartial(text: string): string {
  let out = text.replace(HIDDEN_FENCE, '').replace(/(?:^|\n)[ \t]*`{1,2}[a-z]*$/i, '')
  const fences = (out.match(/(?:^|\n)[ \t]*```/g) ?? []).length
  if (fences % 2) return out
  const start = out.lastIndexOf('\n') + 1
  let line = out.slice(start)
  line = line.replace(/!?\[([^\]\n]*)(?:\]\([^)\n]*|\])?$/, '$1').replace(/^\s*(?:#{1,6}|[-*+]|\d+[.)])\s*$/, '')
  if ((line.match(/`/g) ?? []).length % 2) line += '`'
  else if ((line.match(/\*\*/g) ?? []).length % 2) line = /\*\*\s*$/.test(line) ? line.replace(/\*\*\s*$/, '') : `${line.replace(/\*$/, '').trimEnd()}**`
  out = out.slice(0, start) + line
  return tidyTable(out)
}

/** A table being written: its header waits for the divider under it, and a row half way through is closed, so it draws
 *  inside the table instead of as words with pipes under it (Owner, 25 Dec 2026). */
function tidyTable(text: string): string {
  const lines = text.split('\n')
  let last = lines.length - 1
  if (last > 0 && !lines[last]) last--
  const row = /^\s*\|/
  if (!row.test(lines[last]!)) return text
  let head = last
  while (head > 0 && row.test(lines[head - 1]!)) head--
  if (head === last || !/^\s*\|\s*:?-{2,}/.test(lines[head + 1]!)) return head ? `${lines.slice(0, head).join('\n')}\n` : ''
  if (last > head + 1 && !/\|\s*$/.test(lines[last]!)) lines[last] += ' |'
  return lines.join('\n')
}

/** A reply that means "say nothing" is hidden; while it is being written, its first letters are held back too. */
export function maySilence(text: string): boolean {
  const start = text.trim().toUpperCase()
  return '[SILENT]'.startsWith(start)
}

type Words = { type: string; profile?: string; stored?: string; event?: { type?: string; session_id?: string; execution_generation?: number; payload?: unknown } }
const wordsOf = (msg: Words): string => {
  const p = (msg.event?.payload ?? {}) as { text?: unknown; delta?: unknown }
  return typeof p.text === 'string' ? p.text : typeof p.delta === 'string' ? p.delta : ''
}

/** Word messages in a row for the same answer become one, in the order they came. */
export function mergeWords<T>(messages: T[]): T[] {
  const out: T[] = []
  for (const raw of messages) {
    const msg = raw as Words
    const last = out[out.length - 1] as Words | undefined
    const same = last && last.profile === msg.profile && last.stored === msg.stored && last.event?.session_id === msg.event?.session_id &&
      last.event?.execution_generation === msg.event?.execution_generation
    if (same) out[out.length - 1] = { ...last, event: { ...last.event, payload: { text: wordsOf(last) + wordsOf(msg) } } } as T
    else out.push(raw)
  }
  return out
}
