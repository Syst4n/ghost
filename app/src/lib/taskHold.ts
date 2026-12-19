/**
 * A task started from the Tasks page waits a few seconds before it goes to the bot, so Undo can still take it back
 * (as OpenBot's "took … Undo" strip does, KHA-71). Kept outside the page: leaving the page still sends it.
 */
import { create } from 'zustand'
import { useGroove } from './store'
import { useThreads } from './threads'

export const HOLD_MS = 4000

export interface HeldTask {
  id: string
  profile: string
  text: string
  at: number
  /** A thread of its own, or the bot's chat (a quick question or command, lib/tasks wantsThread). */
  thread: boolean
  /** Where it went once sent: the thread's chat key, or the profile for the bot's chat. */
  chatKey?: string
  /** Why it could not start, if it couldn't. */
  error?: string
  /** Picked by the router (KHA-124): the model tier and why this bot. */
  routed?: boolean
  tier?: 'fast' | 'deep'
  reason?: string
}

export interface StartExtra { routed?: boolean; tier?: 'fast' | 'deep'; reason?: string }

interface HoldState {
  held: HeldTask[]
  /** The last task handed over, for the "took" strip (stays after it is sent, until dismissed). */
  last?: HeldTask
  start: (profile: string, text: string, thread: boolean, extra?: StartExtra) => void
  /** A waiting task goes on the strong model instead (the hand-off line's Stronger). */
  setTier: (id: string, tier: 'fast' | 'deep') => void
  /** Switches a waiting task between a thread of its own and the bot's chat. */
  switchKind: (id: string) => void
  undo: (id: string) => HeldTask | undefined
  dismiss: () => void
}

const timers = new Map<string, number>()

export const useTaskHold = create<HoldState>((set, get) => ({
  held: [],
  start: (profile, text, thread, extra = {}) => {
    const task: HeldTask = { id: `held-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, profile, text, at: Date.now(), thread, ...extra }
    set({ held: [...get().held, task], last: task })
    timers.set(task.id, window.setTimeout(async () => {
      timers.delete(task.id)
      const now = get().held.find((h) => h.id === task.id) ?? task
      try {
        const key = now.thread ? await useThreads.getState().create(profile, text) : profile
        set({ held: get().held.filter((h) => h.id !== task.id), last: get().last?.id === task.id ? { ...now, chatKey: key } : get().last })
        await useGroove.getState().send(key, text, now.tier ? { tier: now.tier } : undefined)
      } catch (error) {
        set({ held: get().held.filter((h) => h.id !== task.id),
          last: { ...now, error: (error as Error)?.message || 'the bot did not open a thread' } })
      }
    }, HOLD_MS))
  },
  setTier: (id, tier) => {
    const change = (h: HeldTask) => (h.id === id ? { ...h, tier } : h)
    const last = get().last
    set({ held: get().held.map(change), last: last ? change(last) : last })
  },
  switchKind: (id) => {
    const flip = (h: HeldTask) => (h.id === id ? { ...h, thread: !h.thread } : h)
    const last = get().last
    set({ held: get().held.map(flip), last: last ? flip(last) : last })
  },
  undo: (id) => {
    const task = get().held.find((h) => h.id === id)
    const timer = timers.get(id)
    if (!task || timer === undefined) return undefined
    window.clearTimeout(timer)
    timers.delete(id)
    set({ held: get().held.filter((h) => h.id !== id), last: undefined })
    return task
  },
  dismiss: () => set({ last: undefined }),
}))
