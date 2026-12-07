/**
 * Small rules shared by the Mac's Ask box (components/QuickAsk.tsx) and files sent to Ghost Bot from outside the
 * window (lib/macShell.ts). No imports, so the tests can load this file on its own.
 */

export interface QuickBot { profile: string; name: string }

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

/** What the Ask-from-anywhere setting says about the current shortcut, in Mac words. */
export function shortcutLabel(shortcut: string): string {
  const words: Record<string, string> = { Alt: '⌥ Option', Super: '⌘ Command', Control: '⌃ Control', Shift: '⇧ Shift' }
  return shortcut.split('+').map((part) => words[part] ?? (part.length === 1 ? part.toUpperCase() : part)).join(' + ')
}
