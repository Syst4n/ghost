/**
 * The live line under a working thread (KHA-91): one short sentence saying what the bot is doing now, such as
 * "Reviewing the sources I found…", "Searching: flights Kaunas to Riga…" or "Opening kaunas-airport.lt…".
 * Owner asked for it on 11 Dec 2026 after looking at OpenBot's Threads page (looked at, not copied).
 * Sources, newest wins: the heading of the model's reasoning summary ("**Reviewing the sources**"), the bot's own
 * commentary between steps, Hermes' one-line description of a step, else the step's name in plain words.
 * No package imports: the iPhone app and the app tests use this file directly.
 */

const MAX = 90
const KEEP = 400

/** One line, cut to MAX, ending in "…" (the line describes work still going on). */
export function asLiveLine(text: string): string {
  const one = text.replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim().replace(/[.:;,!…\s]+$/u, '')
  if (!one) return ''
  const cut = one.length > MAX ? one.slice(0, MAX - 1).replace(/\s+\S*$/, '') : one
  return `${cut}…`
}

/**
 * Hermes sends a few words with a step. For many tools they are only the raw input (a search pattern such as
 * "2446\.79|2,446\.79|PS5", a command, "@e12"), which showed up on the lock screen as if it were news (Owner,
 * 22 Dec 2026). True only for words written for people: a capital, three words or more, and no code signs.
 */
export function readsAsWords(label: string): boolean {
  const text = label.trim()
  if (!/^\p{L}/u.test(text) || /^\p{Ll}/u.test(text)) return false
  if (/[\\|{}<>=$^~\[\]@;_]|\.\*|\/\/|--/.test(text)) return false
  return (text.match(/\p{L}{2,}/gu) ?? []).length >= 3
}

/** The first sentence of the bot's commentary between steps ("Let me check the airport's site. Then …"). */
export function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const end = flat.search(/[.!?](?=\s|$)/)
  return end > 0 ? flat.slice(0, end) : flat
}

/** Reasoning text kept between deltas: only its tail, enough to find the latest heading. */
export function keepReasoning(before: string | undefined, delta: string): string {
  const all = (before ?? '') + delta
  return all.length > KEEP ? all.slice(-KEEP) : all
}

/** The latest finished "**Heading**" in a reasoning summary, or ''. */
export function reasoningHeading(buffer: string): string {
  const all = [...buffer.matchAll(/\*\*([^*\n]{3,120})\*\*/g)]
  return all.length ? all[all.length - 1][1].trim() : ''
}

/** The text of a reasoning or thinking delta event. */
export function deltaText(payload: Record<string, unknown>): string {
  for (const key of ['text', 'delta', 'content']) if (typeof payload[key] === 'string') return payload[key] as string
  return ''
}
