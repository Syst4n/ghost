/** How close to the bottom (px) counts as "at the newest message". */
export const STICK_GAP = 80

/**
 * After a scroll event: does the view still follow the newest message?
 * Only the reader moving up lets go. A scroll we made to the bottom can reach its scroll event after more of a reply
 * has landed, so the gap looks big though nobody scrolled; reading the gap alone let go there and new messages then
 * stayed below the fold (Owner, 19 Dec 2026).
 */
export function followsBottom(was: boolean, lastTop: number, top: number, gap: number): boolean {
  if (gap < STICK_GAP) return true
  if (top < lastTop - 1) return false
  return was
}
