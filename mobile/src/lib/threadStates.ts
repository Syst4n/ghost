/**
 * Each thread's last known state, kept on the phone (Contributor, 18 Dec 2026). At start-up a thread's chat loads a moment
 * later (two at a time), and until then it was listed as Waiting; then the answered ones moved into the folded Done
 * group one by one, so the list looked like it was emptying itself. With the last state kept, every thread starts in
 * the group it was in, and only a real change moves it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import { create } from 'zustand'
import type { TaskState } from '@shared/lib/tasks'

const KEY = 'ghost.threadStates.v1'
const SAVE_DELAY_MS = 1500
const MAX_KEPT = 300

interface ThreadStates { states: Record<string, TaskState>; read: boolean }

export const useThreadStates = create<ThreadStates>(() => ({ states: {}, read: false }))

void AsyncStorage.getItem(KEY).then((raw) => {
  let states: Record<string, TaskState> = {}
  try { states = raw ? JSON.parse(raw) as Record<string, TaskState> : {} } catch { states = {} }
  useThreadStates.setState((s) => ({ states: { ...states, ...s.states }, read: true }))
}, () => useThreadStates.setState({ read: true }))

let timer: ReturnType<typeof setTimeout> | undefined

/** Remembers the states of threads whose chats are loaded; saved a moment later, once things settle. */
export function keepThreadStates(next: Record<string, TaskState>): void {
  const now = useThreadStates.getState().states
  if (Object.entries(next).every(([k, v]) => now[k] === v)) return
  const merged = Object.fromEntries(Object.entries({ ...now, ...next }).slice(-MAX_KEPT))
  useThreadStates.setState({ states: merged })
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { void AsyncStorage.setItem(KEY, JSON.stringify(merged)).catch(() => {}) }, SAVE_DELAY_MS)
}
