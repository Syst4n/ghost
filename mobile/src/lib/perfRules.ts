/** The rules of the speed log (lib/perfLog.ts), kept free of React Native so mobile/tests can run them. */

/** The only names the log may hold. */
export type PerfScreen = 'start' | 'threads' | 'bots' | 'routines' | 'chat' | 'search' | 'list' | 'sheet'

export interface PerfEntry { at: number; kind: 'stall' | 'tap'; screen: PerfScreen; from?: PerfScreen; ms: number }
export interface Touch { x: number; y: number; down: number; up: number }

export const TICK_MS = 100
/** Shorter waits are not written down. */
export const STALL_MS = 150
/** Longer than this the phone was asleep or the app was away, not frozen. */
const AWAY_MS = 20_000
/** Entries kept, oldest out first: about 40 KB. */
export const KEEP = 500
/** A finger that moved further than this (points) scrolled or swiped. */
const TAP_MOVE = 10
/** A screen that comes later than this was not opened by that tap. */
const TAP_MAX_MS = 3000

export const isStall = (late: number) => late >= STALL_MS && late < AWAY_MS

export const isTap = (start: Touch, x: number, y: number) => Math.abs(x - start.x) <= TAP_MOVE && Math.abs(y - start.y) <= TAP_MOVE

/** Milliseconds from the finger lifting (or touching, when the screen came first) to `shown`; null: not from this tap. */
export function tapToScreen(touch: Touch, shown: number): number | null {
  const ms = Math.round(shown - (touch.up || touch.down))
  return ms >= 0 && ms <= TAP_MAX_MS ? ms : null
}
