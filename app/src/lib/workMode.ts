/**
 * What a working bot is doing, as one of a few kinds, for the animated working states (KHA-120).
 * Owner, 18 Dec 2026: "it should focus on the animations, not really the writings" — so each kind gets its own
 * small motion and at most one short word.
 * No package imports: the iPhone app and the app tests use this file directly.
 */

export type WorkMode = 'thinking' | 'browsing' | 'asking' | 'typing' | 'working'

interface ToolLike { kind: string; name?: string; status?: string }
interface ChatLike { status: string; thinking?: boolean; items?: readonly ToolLike[] }

const BROWSING = /^browser_|web_|search|fetch|crawl|scrape|extract|url/i

/** The kind of a tool by its name. */
export function modeOfTool(name: string): WorkMode {
  const n = name.toLowerCase()
  if (n === 'message_agent' || n === 'delegate_task') return 'asking'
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
  if (!chat || !isWorking(chat)) return null
  const items = chat.items ?? []
  for (let i = items.length - 1; i >= 0 && i >= items.length - 40; i--) {
    const it = items[i]!
    if (it.kind === 'user') break
    if (it.kind === 'tool' && it.status === 'running' && it.name) return modeOfTool(it.name)
    if (it.kind === 'computer' && (it.status === 'working' || it.status === 'control')) return 'working'
  }
  if (chat.status === 'streaming') return 'typing'
  return 'thinking'
}

/** The one short word shown beside the motion. */
export const MODE_WORD: Record<WorkMode, string> = {
  thinking: 'Thinking',
  browsing: 'Browsing',
  asking: 'Asking',
  typing: 'Writing',
  working: 'Working',
}
