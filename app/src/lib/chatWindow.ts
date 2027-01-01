/**
 * Long chats open with only their newest part on screen. Scrolling up to within about three screens of the
 * top adds the next few screens of older messages, keeping the message you are reading still.
 * Used by the PC/web transcript and the iPhone app.
 */

/** Rows a chat opens with (about four phone screens). */
export const FIRST_ROWS = 40
/** Rows added each time the reader nears the top, used when a screen's worth can't be measured. */
export const MORE_ROWS = 30
/** Load more when the reader is this many screens from the top. */
export const AHEAD_SCREENS = 3
/** Screens of older messages to add each time. */
export const ADD_SCREENS = 3.5

/** How many of `total` rows to leave out at the start when a chat opens. `firstNew` keeps the "New" divider in view. */
export function initialHidden(total: number, firstNew = -1): number {
  let hidden = Math.max(0, total - FIRST_ROWS)
  if (firstNew >= 0) hidden = Math.min(hidden, Math.max(0, firstNew - 5))
  return hidden
}

/** On Windows a long unread stretch must not mount the entire history just to place
 * the divider. It appears at the same row as the reader scrolls up. */
export function windowsStart(total: number): number {
  return Math.max(0, total - 16)
}

/** Rows to add for `screens` screens, given the rows and height on screen now. */
export function rowsForScreens(shownRows: number, shownHeight: number, screenHeight: number, screens = ADD_SCREENS): number {
  if (shownRows <= 0 || shownHeight <= 0 || screenHeight <= 0) return MORE_ROWS
  const perRow = shownHeight / shownRows
  return Math.max(10, Math.ceil((screens * screenHeight) / perRow))
}

/** Stored rows a chat asks the PC for when it opens, and per older page (about 15-25 turns). */
export const TAIL_ROWS = 160
export const PAGE_ROWS = 160

/** The rows to ask for when a loaded chat is read again: everything already on screen and a margin for new
 *  rows, so a refresh never drops older pages the reader brought in. */
export function tailFor(rawRows?: number): number {
  return Math.max(TAIL_ROWS, (rawRows ?? 0) + 60)
}

const REVEAL = 'groove-chat-reveal'

/** Ask the open transcript to show its whole history (search and reply jumps to an older message). */
export function revealWholeChat(profile: string): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(REVEAL, { detail: profile }))
}

export function onRevealWholeChat(fn: (profile: string) => void): () => void {
  const listener = (event: Event) => fn(String((event as CustomEvent).detail))
  window.addEventListener(REVEAL, listener)
  return () => window.removeEventListener(REVEAL, listener)
}
