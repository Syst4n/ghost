/**
 * Small rules shared by the Mac's Ask box (components/QuickAsk.tsx) and files sent to Ghost Bot from outside the
 * window (lib/macShell.ts). No imports, so the tests can load this file on its own.
 */

export interface QuickBot { profile: string; name: string; picture?: string }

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
