/**
 * Keeping a bot's chat and its threads in step on every app (KHA-90).
 *
 * Two things made chats and threads miss answers:
 * - A live event was matched to a chat only by the session id that chat had already loaded. A thread still loading,
 *   or one whose live id Hermes changed after a re-attach, got no live lines and no reload after the answer.
 *   The hub now adds the session's stored id to each event (`stored`), and the threads list knows every thread's
 *   stored id, so an event finds its chat without the chat being loaded.
 * - A reload asked while the same chat was loading joined that load, which may have read Hermes before the answer
 *   was saved. Now such a reload runs once more after the running load.
 */

export interface SyncChat { sessionId?: string; storedId?: string }
export interface SyncThread { id: string; sessionId: string }

const SEP = '~'

/** The chat key an event belongs to: a thread's ("profile~id"), the bot's own chat (the profile), or undefined
 *  when the event is from a session this app does not show (another chat of the bot, a routine's session). */
export function eventChatKey(
  profile: string,
  ids: { live?: string; stored?: string },
  chats: Record<string, SyncChat | undefined>,
  threads: SyncThread[] | undefined,
): string | undefined {
  const wanted = new Set([ids.live, ids.stored].filter((id): id is string => Boolean(id)))
  if (!wanted.size) return undefined
  const matches = (chat: SyncChat | undefined) => Boolean(chat && ((chat.sessionId && wanted.has(chat.sessionId)) || (chat.storedId && wanted.has(chat.storedId))))
  const thread = (threads ?? []).find((t) => wanted.has(t.sessionId))
  if (thread) return `${profile}${SEP}${thread.id}`
  const loaded = Object.keys(chats).find((key) => key.startsWith(profile + SEP) && matches(chats[key]))
  if (loaded) return loaded
  return matches(chats[profile]) ? profile : undefined
}

/** One load per chat at a time. A reload asked during a load runs again once that load ends, so it reads Hermes
 *  after the change that asked for it. */
export function singleLoads(run: (key: string, refresh: boolean) => Promise<void>): (key: string, refresh?: boolean) => Promise<void> {
  const running = new Map<string, Promise<void>>()
  const again = new Set<string>()
  const load = (key: string, refresh = false): Promise<void> => {
    const active = running.get(key)
    if (active) {
      if (refresh) again.add(key)
      return active
    }
    const loading = run(key, refresh).finally(() => {
      running.delete(key)
      if (again.delete(key)) void load(key, true)
    })
    running.set(key, loading)
    return loading
  }
  return load
}
