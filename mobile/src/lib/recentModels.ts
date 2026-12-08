/** The models picked last on this phone (any bot), newest first, for the composer's model menu. */
import type { ModelRef } from '@shared/types'
import { getItem, setItem } from './storage'

const KEY = 'ghost.recentModels'
const MAX = 6
let recent: { provider: string; model: string }[] = []
let loaded = false
const listeners = new Set<() => void>()

export function recentModels(): { provider: string; model: string }[] {
  if (!loaded) {
    loaded = true
    void getItem(KEY).then((raw) => {
      try { recent = raw ? JSON.parse(raw) : [] } catch { recent = [] }
      for (const l of listeners) l()
    }).catch(() => {})
  }
  return recent
}

export function onRecentModels(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function rememberModel(ref: ModelRef): void {
  if (!ref.provider || !ref.model) return
  const entry = { provider: ref.provider, model: ref.model }
  recent = [entry, ...recent.filter((r) => r.provider !== entry.provider || r.model !== entry.model)].slice(0, MAX)
  void setItem(KEY, JSON.stringify(recent)).catch(() => {})
  for (const l of listeners) l()
}
