/**
 * A bot handed its job to the right one (KHA-133): the hub opened a thread with that bot and names both chats. The
 * screen that shows the old chat goes on in the new one; every other screen stays where it is.
 */
export interface Moved {
  /** The chat key it left: a thread ("chef~1a2b") or the bot's own chat ("chef"). */
  from: string
  /** The new thread's chat key. */
  to: string
}

const listeners = new Set<(moved: Moved) => void>()

export function onMoved(listener: (moved: Moved) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The hub's `moved` message as chat keys; undefined when it names no new thread. */
export function movedKeys(msg: { profile: string; thread?: string | null; to: string }): Moved | undefined {
  if (!msg.profile || !msg.to?.includes('~')) return undefined
  return { from: msg.thread ? `${msg.profile}~${msg.thread}` : msg.profile, to: msg.to }
}

export function tellMoved(moved: Moved): void {
  listeners.forEach((listener) => listener(moved))
}
