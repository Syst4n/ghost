/**
 * Which work the Live Activity shows (KHA-103). Pure, no package imports, so tests run it in Node.
 * Something waiting for Owner (an OK, a question) comes first, then the bot that started working most recently.
 */
import type { LiveState, LiveWork } from '../../modules/ghost-live'

export interface LiveTask {
  key: string
  profile: string
  chatKey: string
  state: string
  title?: string
  request: string
  live?: string
  ts?: number
}

/** A chat's plan (Hermes todo list), by chat key. */
export type PlanOf = (chatKey: string) => { text: string; status: string }[] | undefined

export interface LiveBot {
  profile: string
  name: string
  color: string
  avatarColor?: string | null
  chatAccent?: string | null
}

const RANK: Record<string, number> = { approval: 0, question: 1, working: 2 }
/** A task's own time is trusted as its start only when recent; else the time the app first saw it working. */
const TRUST_TS_MS = 6 * 60 * 60 * 1000

export const isLive = (state: string) => state in RANK

/** The task's start: its request time when recent, else the first time this app saw it working. */
export function startOf(task: LiveTask, seen: Map<string, number>, now: number): number {
  if (!seen.has(task.key)) seen.set(task.key, now)
  const first = seen.get(task.key)!
  const ts = task.ts && task.ts < 1e12 ? task.ts * 1000 : task.ts
  return ts && ts <= now && now - ts < TRUST_TS_MS ? Math.min(ts, first) : first
}

function lineOf(task: LiveTask): string {
  if (task.state === 'approval') return task.title || task.request || 'Waiting for your OK'
  if (task.state === 'question') return task.title || task.request || 'Asked you a question'
  return task.live || 'Working…'
}

export function pickLive(tasks: LiveTask[], bots: LiveBot[], seen: Map<string, number>, now: number, planOf: PlanOf = () => undefined): LiveWork | null {
  const live = tasks.filter((t) => isLive(t.state))
  // Forget tasks that stopped, so a new request in the same chat starts its own clock.
  for (const key of [...seen.keys()]) if (!live.some((t) => t.key === key)) seen.delete(key)
  if (!live.length) return null
  const starts = new Map(live.map((t) => [t.key, startOf(t, seen, now)]))
  const top = [...live].sort((a, b) => RANK[a.state] - RANK[b.state] || starts.get(b.key)! - starts.get(a.key)!)[0]
  const bot = bots.find((b) => b.profile === top.profile)
  const plan = planOf(top.chatKey) ?? []
  return {
    state: top.state as LiveState,
    profile: top.profile,
    name: bot?.name ?? top.profile,
    color: bot?.chatAccent || bot?.avatarColor || bot?.color || '#905AFB',
    line: lineOf(top).replace(/\s+/g, ' ').trim().slice(0, 140),
    since: starts.get(top.key)!,
    more: live.length - 1,
    chat: top.chatKey,
    done: plan.filter((t) => t.status === 'completed').length,
    total: plan.length,
    // Waiting says what it wants in the island ("Reply", "OK?"); style 'a' shows an icon instead.
    style: 'b',
  }
}

/** The state to leave on the lock screen when the shown task stops: its answer, or its error. Null ends at once. */
export function finalOf(last: LiveWork, tasks: LiveTask[]): LiveWork | null {
  const now = tasks.find((t) => t.chatKey === last.chat)
  if (!now || now.state === 'answered') return { ...last, state: 'done', line: 'Answer ready. Tap to read it.', more: 0, done: last.total }
  if (now.state === 'failed') return { ...last, state: 'failed', line: 'Tap to see what went wrong.', more: 0 }
  return null
}

/** Same content as last time, ignoring nothing: the clock runs on the phone, so `since` only changes on a new task. */
export const sameWork = (a: LiveWork | null, b: LiveWork | null) => JSON.stringify(a) === JSON.stringify(b)
