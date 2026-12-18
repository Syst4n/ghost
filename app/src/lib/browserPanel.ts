/**
 * The bot's browser next to the chat on the Mac (KHA-114). The bots' Chrome runs without a window, so the app shows
 * it: a side panel opens by itself while the active bot browses, and Watch on the status line opens it again after
 * Owner closed it. One look at the hub every few seconds per bot, shared by everything that asks.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { hub } from './hub'
import type { TakeoverStatus } from './takeover'

const POLL_MS = 3000

interface BrowserPanel {
  /** The bot whose browser the panel shows, or ''. */
  shown: string
  /** Bots whose panel Owner closed during this run: it stays closed until their next run. */
  shut: Record<string, true>
  show: (profile: string) => void
  /** Owner closed it: keep it closed for the rest of this run. */
  close: () => void
  /** The panel went away by itself (the browser closed, another bot opened). */
  hide: () => void
  /** A new run starts: the panel may open by itself again. */
  reopenable: (profile: string) => void
}

export const useBrowserPanel = create<BrowserPanel>((set, get) => ({
  shown: '',
  shut: {},
  show: (profile) => set({ shown: profile, shut: withoutKey(get().shut, profile) }),
  close: () => {
    const { shown, shut } = get()
    set({ shown: '', shut: shown ? { ...shut, [shown]: true } : shut })
  },
  hide: () => set({ shown: '' }),
  reopenable: (profile) => { if (get().shut[profile]) set({ shut: withoutKey(get().shut, profile) }) },
}))

function withoutKey(rec: Record<string, true>, key: string): Record<string, true> {
  if (!rec[key]) return rec
  const next = { ...rec }
  delete next[key]
  return next
}

// ---------------------------------------------------------------- is the bot's browser open? (shared polling)

type Poll = { open: boolean; users: number; timer: number; listeners: Set<() => void> }
const polls = new Map<string, Poll>()

function look(profile: string, poll: Poll): void {
  hub.rest<TakeoverStatus>(`/api/takeover/status?profile=${encodeURIComponent(profile)}`).then(
    (st) => setOpen(poll, !!(st.watch ?? st.open)),
    () => setOpen(poll, false),
  )
}

function setOpen(poll: Poll, open: boolean): void {
  if (poll.open === open) return
  poll.open = open
  poll.listeners.forEach((fn) => fn())
}

function watchProfile(profile: string, listener: () => void): () => void {
  let poll = polls.get(profile)
  if (!poll) {
    poll = { open: false, users: 0, timer: 0, listeners: new Set() }
    polls.set(profile, poll)
    const p = poll
    look(profile, p)
    p.timer = window.setInterval(() => look(profile, p), POLL_MS)
  }
  poll.users++
  poll.listeners.add(listener)
  const p = poll
  return () => {
    p.listeners.delete(listener)
    if (--p.users > 0) return
    window.clearInterval(p.timer)
    polls.delete(profile)
  }
}

/** True while the bot's browser (or the shared one it works in) is open. Only looks while `active`. */
export function useBrowserOpen(profile: string, active: boolean): boolean {
  const key = active && profile ? profile : ''
  const subscribe = useCallback((fn: () => void) => (key ? watchProfile(key, fn) : () => {}), [key])
  return useSyncExternalStore(
    subscribe,
    () => (key ? polls.get(key)?.open ?? false : false),
  )
}

/** A run starting or ending lets the panel open by itself again next time. */
export function useRunResets(profile: string, working: boolean): void {
  useEffect(() => { if (!working && profile) useBrowserPanel.getState().reopenable(profile) }, [profile, working])
}
