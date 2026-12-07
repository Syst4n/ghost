/**
 * What a widget button or Control Center control asked the chat's composer to do once it opens: bring the keyboard
 * up, start the mic, open the camera or the photo library. The chat screen mounts after the link is handled, so the
 * request waits here until that bot's composer takes it.
 */
export type ComposeMode = 'type' | 'voice' | 'camera' | 'photo'

export const COMPOSE_MODES: readonly ComposeMode[] = ['type', 'voice', 'camera', 'photo']

/** A request older than this is from an earlier visit and is dropped. */
const MAX_AGE_MS = 15_000

type Request = { mode: ComposeMode; at: number }
type Listener = (profile: string) => void

const pending = new Map<string, Request>()
const listeners = new Set<Listener>()

export const isComposeMode = (value: unknown): value is ComposeMode => COMPOSE_MODES.includes(value as ComposeMode)

export function requestCompose(profile: string, mode: ComposeMode, now = Date.now()): void {
  pending.set(profile, { mode, at: now })
  listeners.forEach((listener) => listener(profile))
}

/** The waiting request for this bot, once: taking it clears it. */
export function takeCompose(profile: string, now = Date.now()): ComposeMode | null {
  const request = pending.get(profile)
  pending.delete(profile)
  if (!request || now - request.at > MAX_AGE_MS) return null
  return request.mode
}

export function onCompose(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
