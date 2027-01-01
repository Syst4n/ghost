/** What the Settings pages show, read ahead when Settings opens (same idea as the PC's lib/settingsReads.ts), so a page is complete on its first
 *  frame. Each page still reads its own again. Kept in memory for the address it came from, never written to the phone. */
import { hub } from './hub'

const kept = new Map<string, unknown>()
const running = new Map<string, Promise<unknown>>()
const key = (path: string) => `${hub.media('/')}${path}`

export const keptRead = <T,>(path: string): T | undefined => kept.get(key(path)) as T | undefined
export const keepRead = <T,>(path: string, value: T): T => { kept.set(key(path), value); return value }

export function read<T>(path: string): Promise<T> {
  const k = key(path)
  const now = running.get(k)
  if (now) return now as Promise<T>
  const asked = hub.rest<T>(path).then((v) => { kept.set(k, v); return v }).finally(() => running.delete(k))
  running.set(k, asked)
  return asked
}

const PATHS = ['/api/permissions', '/api/vault', '/api/knowledge', '/api/owner-rules', '/api/owner-profile', '/api/owner-facts', '/api/connectors/overview']
/** A path an older hub doesn't know is skipped. */
export const readAhead = () => { for (const path of PATHS) void read(path).catch(() => {}) }
