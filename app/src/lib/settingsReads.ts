/** What the Settings pages show, read ahead (Owner, 1 Jan 2027: cards came in late). Opening Settings reads every page's values at once, so a
 *  page you pick is complete on its first frame; each page still reads its own again and keeps what it got. Values stay in memory only. */
import { hub } from './hub'

const kept = new Map<string, unknown>()
const running = new Map<string, Promise<unknown>>()

/** The last value read, for a page's first frame. */
export const keptRead = <T,>(path: string): T | undefined => kept.get(path) as T | undefined
/** Keep what a save answered, so the page doesn't open on the old value. */
export const keepRead = <T,>(path: string, value: T): T => { kept.set(path, value); return value }

/** Read a value and keep it. Two readers at the same moment share one request. */
export function read<T>(path: string): Promise<T> {
  const now = running.get(path)
  if (now) return now as Promise<T>
  const asked = hub.rest<T>(path).then((v) => keepRead(path, v)).finally(() => running.delete(path))
  running.set(path, asked)
  return asked
}

export const SETTINGS_READS = ['/api/notify', '/api/vault', '/api/permissions', '/api/knowledge', '/api/memory', '/api/browsers', '/api/browser-stealth', '/api/team/caps',
  '/api/restart', '/api/runaway', '/api/local-models', '/api/agents/keys', '/api/owner-facts', '/api/owner-rules', '/api/owner-profile', '/api/pair/links', '/api/connectors/overview',
  ...['openrouter', 'anthropic', 'gemini'].map((slug) => `/api/providers/key?slug=${slug}`)]
/** Called when Settings opens. A path an older hub doesn't know is skipped. */
export function readAhead(paths: readonly string[] = SETTINGS_READS): void {
  for (const path of paths) void read(path).catch(() => {})
}
