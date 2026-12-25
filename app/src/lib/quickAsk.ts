/**
 * Small rules shared by the Mac's Ask box (components/QuickAsk.tsx) and files sent to Ghost Bot from outside the
 * window (lib/macShell.ts). No imports, so the tests can load this file on its own.
 */

export interface QuickBot { profile: string; name: string; picture?: string; working?: boolean }

/** A chat's turn is running (the box's busy dot, the menu bar's "working"); opening a chat is not work. */
const WORKING = new Set(['sending', 'thinking', 'streaming', 'stopping'])
export const isWorking = (status: string | undefined): boolean => Boolean(status && WORKING.has(status))

/** The bot the Ask box offers: the one already picked, else the one asked last, else the first. */
export function pickBot(bots: QuickBot[], current: string, last: string | null): string {
  const has = (profile: string | null) => Boolean(profile) && bots.some((b) => b.profile === profile)
  if (has(current)) return current
  if (has(last)) return last as string
  return bots[0]?.profile ?? ''
}

/** Which chat files from the Dock or Finder go to: the open one, else the first bot that isn't hidden. */
export function fileTarget(active: string, bots: { profile: string; hidden?: boolean }[]): string {
  if (active && bots.some((b) => b.profile === active)) return active
  return bots.find((b) => !b.hidden)?.profile ?? ''
}

const MAC_KEYS: Record<string, string> = { Alt: '⌥ Option', Super: '⌘ Command', Control: '⌃ Control', Shift: '⇧ Shift' }
const WINDOWS_KEYS: Record<string, string> = { Alt: 'Alt', Super: 'Win', Control: 'Ctrl', Shift: 'Shift' }

/** What the Ask-from-anywhere setting says about the current shortcut, in Mac or Windows words. */
export function shortcutLabel(shortcut: string, windows = false): string {
  const words = windows ? WINDOWS_KEYS : MAC_KEYS
  return shortcut.split('+').map((part) => words[part] ?? (part.length === 1 ? part.toUpperCase() : part)).join(' + ')
}

/** Most files one Ask-box message takes (the message box takes 8). */
export const MAX_BOX_FILES = 8

/** Add dropped or pasted files to the box's list: no repeats, at most MAX_BOX_FILES. */
export function addFiles(current: string[], more: string[]): string[] {
  const next = [...current]
  for (const path of more) if (path && !next.includes(path)) next.push(path)
  return next.slice(0, MAX_BOX_FILES)
}

/** The name shown for a file in the box (pasted screenshots carry a time stamp in front, see quick_ask_paste). */
export function fileName(path: string): string {
  const base = path.split('/').pop() ?? path
  return base.replace(/^\d{13}-/, '')
}

/** Spoken words added to what is already typed in the box, with one space between. */
export function joinSpoken(typed: string, said: string): string {
  const words = said.trim()
  const before = typed.trimEnd()
  return before ? `${before} ${words}` : words
}

/** While the question starts with "@" and a partial name ("@con"), the part after "@"; otherwise null. */
export function mentionQuery(text: string): string | null {
  const match = /^@([^\s@]*)$/.exec(text)
  return match ? match[1] : null
}

/** The bots whose name (any word of it) or profile starts with `query`, best first. */
export function matchBots(bots: QuickBot[], query: string): QuickBot[] {
  const q = query.trim().toLowerCase()
  if (!q) return bots
  const starts = (bot: QuickBot) => bot.name.toLowerCase().startsWith(q) || bot.profile.toLowerCase().startsWith(q)
  const wordStarts = (bot: QuickBot) => bot.name.toLowerCase().split(/\s+/).some((word) => word.startsWith(q))
  return [...bots.filter(starts), ...bots.filter((bot) => !starts(bot) && wordStarts(bot))]
}

/** "@name rest of the question": the bot that name picks (when only one fits, or one fits exactly) and the rest. */
export function leadingMention(text: string, bots: QuickBot[]): { profile: string; rest: string } | null {
  const match = /^@(\S+)\s+([\s\S]*)$/.exec(text)
  if (!match) return null
  const name = match[1].toLowerCase()
  const found = matchBots(bots, name)
  const exact = found.find((bot) => bot.profile.toLowerCase() === name || bot.name.toLowerCase() === name)
  const pick = exact ?? (found.length === 1 ? found[0] : undefined)
  return pick ? { profile: pick.profile, rest: match[2] } : null
}

/** The question with "@FirstName " in front (KHA-129: naming the bot for the router), replacing one already there. */
export function withMention(text: string, name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? ''
  const rest = text.replace(/^@\S*\s*/, '')
  return first ? `@${first} ${rest}` : rest
}

/** ⌘1-9 (Ctrl+1-9 on Windows): the bot at that place in the list. */
export function botByNumber(bots: QuickBot[], key: string): string | null {
  if (!/^[1-9]$/.test(key)) return null
  return bots[Number(key) - 1]?.profile ?? null
}

/** Copied text added to a question: after it, on its own lines. */
export function withCopied(typed: string, copied: string): string {
  const before = typed.trimEnd()
  return before ? `${before}\n\n${copied}` : copied
}

/** The question with the text selected when the box opened, quoted under it (the selection alone if nothing typed). */
export function withSelection(question: string, selected: string | null): string {
  if (!selected?.trim()) return question
  const quote = selected.trim().split('\n').map((line) => `> ${line}`).join('\n')
  const asked = question.trim()
  return asked ? `${asked}\n\n${quote}` : quote
}

/** What the box shows of a bot's answer so far: the new answer messages of the turn the box started. */
export interface AnswerItem { id: string; kind: string; text?: string; ts?: number; interim?: boolean }

export function answerSoFar(items: AnswerItem[], before: Set<string>, since: number): { text: string; needsChat: boolean } {
  const fresh = items.filter((item) => !before.has(item.id) && (item.ts === undefined || item.ts >= since))
  const text = fresh.filter((item) => item.kind === 'assistant' && !item.interim && item.text).map((item) => item.text).join('\n\n')
  return { text, needsChat: fresh.some((item) => item.kind === 'approval' || item.kind === 'computer') }
}
