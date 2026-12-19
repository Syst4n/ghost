/**
 * What a working bot is doing, as one of a few kinds, for the animated working states (KHA-120).
 * Owner, 18 Dec 2026: "it should focus on the animations, not really the writings" — so each kind gets its own
 * small motion and at most one short word.
 * No package imports: the iPhone app and the app tests use this file directly.
 */

export type WorkMode = 'thinking' | 'browsing' | 'asking' | 'question' | 'waiting' | 'typing' | 'working'
  /** Owner picked these three on 18 Dec 2026: a permission or an error that needs him, a turn just finished, and
   *  a still chat just opened. done and hello last a moment (afterglow, AFTERGLOW_MS). */
  | 'stuck' | 'done' | 'hello'

interface ToolLike { kind: string; name?: string; status?: string; ask?: string }
interface ChatLike { status: string; thinking?: boolean; activity?: string; items?: readonly ToolLike[] }

const BROWSING = /^browser_|web_|search|fetch|crawl|scrape|extract|url/i

/** The kind of a tool by its name. */
export function modeOfTool(name: string): WorkMode {
  const n = name.toLowerCase()
  if (n === 'message_agent' || n === 'delegate_task') return 'asking'
  if (n === 'clarify') return 'question'
  if (BROWSING.test(n)) return 'browsing'
  return 'working'
}

/** True while the bot is on a turn (sending, thinking or writing). */
export function isWorking(chat: ChatLike | undefined): boolean {
  if (!chat) return false
  return chat.status === 'sending' || chat.status === 'thinking' || chat.status === 'streaming' || Boolean(chat.thinking && chat.status !== 'idle')
}

/** What the bot is doing now, or null when it is idle. A running step wins over writing, writing over thinking. */
export function workMode(chat: ChatLike | undefined): WorkMode | null {
  if (!chat) return null
  const items = chat.items ?? []
  const recent: ToolLike[] = []
  for (let i = items.length - 1; i >= 0 && i >= items.length - 40; i--) {
    const it = items[i]!
    if (it.kind === 'user') break
    recent.push(it)
  }
  // A card waiting for Owner, even between turns: a question is the bot asking you; a permission means it is stuck
  // until you answer.
  const open = recent.filter((it) => it.kind === 'approval' && it.status === 'open')
  if (open.some((it) => it.ask !== 'approval')) return 'question'
  if (open.length) return 'stuck'
  // The turn ended on an error: stuck until Owner writes again.
  if (!isWorking(chat)) return recent[0]?.kind === 'error' ? 'stuck' : null
  if (/^Waiting/.test(chat.activity ?? '')) return 'waiting'
  for (const it of recent) {
    if (it.kind === 'tool' && it.status === 'running' && it.name) return modeOfTool(it.name)
    if (it.kind === 'computer' && (it.status === 'working' || it.status === 'control')) return 'working'
  }
  if (chat.status === 'streaming') return 'typing'
  return 'thinking'
}

/** How long done and hello play, in ms. */
export const AFTERGLOW_MS = 2600

/**
 * The mode to show, given the one before: a turn that just ended plays done for a moment, and a still chat that was
 * just opened plays hello. `prev` is the last mode shown, `now` what workMode says, `opened` true right after the
 * chat appeared.
 */
export function afterglow(prev: WorkMode | null, now: WorkMode | null, opened: boolean): WorkMode | null {
  if (now) return now
  if (opened) return 'hello'
  const busy: (WorkMode | null)[] = ['thinking', 'browsing', 'asking', 'waiting', 'typing', 'working']
  return busy.includes(prev) ? 'done' : null
}

/** The one short word shown beside the motion. */
export const MODE_WORD: Record<WorkMode, string> = {
  thinking: 'Thinking',
  browsing: 'Browsing',
  asking: 'Asking',
  question: 'Asking you',
  waiting: 'Waiting',
  typing: 'Writing',
  working: 'Working',
  stuck: 'Needs you',
  done: 'Done',
  hello: 'Hi',
}
