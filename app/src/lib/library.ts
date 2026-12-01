import type { LibraryItem } from '../types'
import { rememberUploadTypes } from './uploadTypes'

/** Share one request across startup, Library and search. Open pages fetch their own contents. */
export function createLibraryLoader(read: (profile: string) => Promise<LibraryItem[]>, save: (profile: string, items: LibraryItem[]) => void) {
  const pending = new Map<string, Promise<LibraryItem[]>>()
  const cached = new Map<string, { items: LibraryItem[]; at: number }>()
  return (profile: string, refresh = false) => {
    const existing = pending.get(profile)
    if (existing) return existing
    const hit = cached.get(profile)
    if (!refresh && hit && Date.now() - hit.at < 20_000) return Promise.resolve(hit.items)
    const request = read(profile).then((items) => {
      cached.set(profile, { items, at: Date.now() })
      save(profile, items)
      rememberUploadTypes(items)
      return items
    }).finally(() => pending.delete(profile))
    pending.set(profile, request)
    return request
  }
}
