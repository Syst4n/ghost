/**
 * Waiting tasks of a bot's own chat that Owner chose not to answer (KHA-89), by task key, kept on this phone. They
 * leave the Threads list; threads are ended on the hub instead, so every device sees it. A new message makes a new
 * task. Nothing is dismissed on its own.
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import { create } from 'zustand'

const STORE_KEY = 'ghost.tasks.dismissed'
const KEEP = 300

interface DismissState {
  keys: ReadonlySet<string>
  dismiss: (key: string) => void
}

export const useTaskDismiss = create<DismissState>((set, get) => ({
  keys: new Set(),
  dismiss: (key) => {
    const list = [...new Set([...get().keys, key])].slice(-KEEP)
    set({ keys: new Set(list) })
    AsyncStorage.setItem(STORE_KEY, JSON.stringify(list)).catch((error) => console.warn('Tasks: dismissal not saved', error))
  },
}))

AsyncStorage.getItem(STORE_KEY).then((raw) => {
  const list: unknown = raw ? JSON.parse(raw) : []
  if (!Array.isArray(list)) return
  const saved = list.filter((k): k is string => typeof k === 'string')
  useTaskDismiss.setState((st) => ({ keys: new Set([...saved, ...st.keys]) }))
}).catch((error) => console.warn('Tasks: dismissals not read', error))
