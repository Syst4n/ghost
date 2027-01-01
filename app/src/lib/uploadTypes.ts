/**
 * The real type of files sent to a bot, from the hub's Library (which reads a file's first bytes when its name has
 * no extension). A chat rebuilds sent files from the transcript, where "Airport" or "Jane_Doe_Resume" carry no
 * type, so their cards asked here and showed a plain file icon. Plain module (no React): PC and iPhone subscribe
 * with their own useSyncExternalStore.
 */
import { uploadIdOf } from './files'

const types = new Map<string, string>()
const sizes = new Map<string, number>()
const listeners = new Set<() => void>()
let version = 0

export function uploadType(url: string): string | undefined {
  const id = uploadIdOf(url)
  return id ? types.get(id) : undefined
}

/** How big a sent file is: the transcript doesn't say, so "11 KB" was gone after a restart. */
export function uploadSize(url: string): number | undefined {
  const id = uploadIdOf(url)
  return id ? sizes.get(id) : undefined
}

export const subscribeUploadTypes = (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn))
export const uploadTypesVersion = () => version

export function rememberUploadTypes(items: { id: string; mime: string; size?: number }[]): void {
  let changed = false
  for (const it of items) {
    if (it.mime && it.mime !== 'application/octet-stream' && types.get(it.id) !== it.mime) {
      types.set(it.id, it.mime)
      changed = true
    }
    if (it.size && sizes.get(it.id) !== it.size) {
      sizes.set(it.id, it.size)
      changed = true
    }
  }
  if (changed) {
    version++
    for (const fn of listeners) fn()
  }
}
