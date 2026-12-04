/**
 * The real type of files sent to a bot, from the hub's Library (which reads a file's first bytes when its name has
 * no extension). A chat rebuilds sent files from the transcript, where "Airport" or "Jane_Doe_Resume" carry no
 * type, so their cards asked here and showed a plain file icon. Plain module (no React): PC and iPhone subscribe
 * with their own useSyncExternalStore.
 */
import { uploadIdOf } from './files'

const types = new Map<string, string>()
const listeners = new Set<() => void>()
let version = 0

export function uploadType(url: string): string | undefined {
  const id = uploadIdOf(url)
  return id ? types.get(id) : undefined
}

export const subscribeUploadTypes = (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn))
export const uploadTypesVersion = () => version

export function rememberUploadTypes(items: { id: string; mime: string }[]): void {
  let changed = false
  for (const it of items) {
    if (it.mime && it.mime !== 'application/octet-stream' && types.get(it.id) !== it.mime) {
      types.set(it.id, it.mime)
      changed = true
    }
  }
  if (changed) {
    version++
    for (const fn of listeners) fn()
  }
}
