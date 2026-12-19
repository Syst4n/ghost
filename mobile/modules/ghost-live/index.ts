/**
 * Ghost Bot's Live Activity (KHA-103): one working bot in the Dynamic Island and on the lock screen. Builds without
 * the module (older installs, Android, web) get no-ops.
 */
import { requireOptionalNativeModule } from 'expo'

export type LiveState = 'working' | 'approval' | 'question' | 'done' | 'failed'

export interface LiveWork {
  state: LiveState
  profile: string
  name: string
  color: string
  line: string
  /** Epoch milliseconds the work started. */
  since: number
  more: number
  /** Chat to open on a tap: the profile, or a thread's key. */
  chat: string
  /** The bot's plan: steps finished and steps in all (0 and 0 without one). */
  done: number
  total: number
  /** Look: 'a' calm (breathing sparkle), 'b' busy (dots). */
  style?: 'a' | 'b'
  /** A hub approval to answer with the activity's Approve / Deny buttons, and their words. */
  ask?: string
  allow?: string
  deny?: string
  /** What a working bot is doing (lib/workMode: thinking, browsing, asking, waiting, typing, working), so the
   *  island draws the bot in that pose (KHA-120). */
  mode?: string
}

const native = requireOptionalNativeModule<{
  enabled(): boolean
  show(work: LiveWork): Promise<boolean>
  end(work: LiveWork | null): Promise<void>
  count(): number
  setHub?(base: string, token: string): void
}>('GhostLive')

/** Lets the activity's Approve / Deny reach the hub (kept in the keychain, readable only while unlocked). Empty
 *  values forget it. Older builds without the function ignore it. */
export function setLiveHub(base: string, token: string) {
  try {
    native?.setHub?.(base, token)
  } catch (e) {
    console.warn('Live Activity hub not saved', e)
  }
}

/** True when this build has Live Activities and they are on for Ghost Bot. */
export function liveEnabled(): boolean {
  try {
    return !!native?.enabled()
  } catch {
    return false
  }
}

export async function showLive(work: LiveWork): Promise<boolean> {
  if (!native) return false
  try {
    return await native.show(work)
  } catch (e) {
    console.warn('Live Activity update failed', e)
    return false
  }
}

/** Ends the Live Activity; with `last` it shows that state (the green check) for a few seconds first. */
export async function endLive(last: LiveWork | null = null): Promise<void> {
  if (!native) return
  try {
    await native.end(last)
  } catch (e) {
    console.warn('Live Activity end failed', e)
  }
}

export function liveCount(): number {
  try {
    return native?.count() ?? 0
  } catch {
    return 0
  }
}
