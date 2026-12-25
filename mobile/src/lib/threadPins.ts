/** Threads pinned to the top of the thread list (KHA-161), by chat key, kept on this phone. */
import AsyncStorage from '@react-native-async-storage/async-storage'
import { create } from 'zustand'

const STORE_KEY = 'ghost.threads.pinned'

interface PinState {
  keys: ReadonlySet<string>
  set: (key: string, on: boolean) => void
}

export const useThreadPins = create<PinState>((set, get) => ({
  keys: new Set(),
  set: (key, on) => {
    if (get().keys.has(key) === on) return
    const list = on ? [key, ...get().keys] : [...get().keys].filter((k) => k !== key)
    set({ keys: new Set(list) })
    AsyncStorage.setItem(STORE_KEY, JSON.stringify(list)).catch((error) => console.warn('Threads: pin not saved', error))
  },
}))

AsyncStorage.getItem(STORE_KEY).then((raw) => {
  const list: unknown = raw ? JSON.parse(raw) : []
  if (!Array.isArray(list)) return
  const saved = list.filter((k): k is string => typeof k === 'string')
  useThreadPins.setState((st) => ({ keys: new Set([...st.keys, ...saved]) }))
}).catch((error) => console.warn('Threads: pins not read', error))
