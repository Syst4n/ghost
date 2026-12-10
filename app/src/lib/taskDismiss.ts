/**
 * Waiting tasks of a bot's own chat that Owner chose not to answer (KHA-89), by task key, kept on this device: they
 * move to Done. Threads are ended on the hub instead, so every device sees it. A new message makes a new task.
 */
import { create } from 'zustand'

const STORE_KEY = 'ghost.tasks.dismissed'
const KEEP = 300

function load(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}

interface DismissState {
  keys: ReadonlySet<string>
  dismiss: (key: string) => void
}

export const useTaskDismiss = create<DismissState>((set, get) => ({
  keys: new Set(load()),
  dismiss: (key) => {
    const list = [...new Set([...get().keys, key])].slice(-KEEP)
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(list))
    } catch (error) {
      console.warn('Tasks: dismissal not saved', error)
    }
    set({ keys: new Set(list) })
  },
}))
