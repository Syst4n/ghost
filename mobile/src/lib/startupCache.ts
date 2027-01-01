/**
 * The startup snapshot (KHA-55, 10 Dec 2026): after an install or an update the phone showed the logo for up to 8 s,
 * then Home's spinner for another 15 s, because the bot list and every chat came only from the PC. The phone now keeps
 * a small copy of the bot list and the newest messages of Home's chat and of the chat open last, shows it at once on
 * the next start, and lets the PC's answer replace it as soon as it comes (lib/store.ts).
 *
 * Pure helpers, kept free of React Native so mobile/tests can run them in plain Node: the storage (AsyncStorage on the
 * phone) is handed in by the store.
 */
import type { Bot, ChatState, Item } from '@shared/types'

/** Match the chat list's one-second tolerance. A tool timestamp alone is not a visible reply. */
export function previewAhead(chat?: ChatState, bot?: Pick<Bot, 'preview' | 'lastActive'>): boolean {
  if (!chat?.loaded || chat.status !== 'idle' || !bot?.preview || !bot.lastActive) return false
  for (let i = chat.items.length - 1; i >= 0; i--) {
    const it = chat.items[i]!
    if (it.kind === 'assistant' && (it.interim || it.streaming)) continue
    if (it.kind === 'assistant' || it.kind === 'user' || it.kind === 'incoming') {
      return (it.ts ?? 0) < bot.lastActive - 1
    }
  }
  return true
}

/** A new shape gets a new key (and VERSION): an older copy is then simply never read again. */
export const STARTUP_CACHE_KEY = 'ghost.startup.v1'
const VERSION = 1
/** The newest messages kept per chat: about a screen and a half, enough to fill Home while the PC answers. */
export const CACHED_ITEMS = 40
/** The first two chats (Home's and the one open last) get CACHED_ITEMS; the others one screen's worth. */
const FULL_CHATS = 2
export const OTHER_ITEMS = 14
/** Longer messages are cut: the copy only has to fill the screen until the PC's full text replaces it. */
const MAX_TEXT = 20_000
/** Past this the copy keeps fewer messages, then none (a chat full of long code answers). */
export const MAX_SNAPSHOT_CHARS = 400_000
/** Saves wait for things to settle (a turn ending touches the chat several times in a row). */
export const SAVE_DELAY_MS = 1500

export interface StartupSnapshot {
  v: typeof VERSION
  /** When it was written, in ms. */
  at: number
  bots: Bot[]
  sections: string[]
  userName: string
  /** The chat open last (a profile or a thread's key), so the next start loads it with Home's. */
  lastOpen: string
  /** Chat key -> its newest messages. */
  chats: Record<string, Item[]>
}

export interface SnapshotStorage {
  getItem: (key: string) => Promise<string | null>
  setItem: (key: string, value: string) => Promise<void>
  removeItem: (key: string) => Promise<void>
}

/** A picture or file carried inline (data: or blob:) is dropped: it can be megabytes, and the PC sends it again. */
const inline = (url: string | undefined) => !!url && /^(data:|blob:)/i.test(url)
const cut = (text: string) => (text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text)

/**
 * One message as it is kept: nothing that only made sense while the app ran (a message still waiting to go out,
 * a live bubble, a running step, an open question with buttons), and no inline pictures. Null: not kept.
 */
export function slimItem(item: Item): Item | null {
  switch (item.kind) {
    case 'user': {
      if (item.pending) return null
      const { steered: _steered, steerSent: _sent, ...rest } = item
      const attachments = item.attachments?.filter((a) => !inline(a.url))
      const images = item.images?.filter((src) => !inline(src))
      return { ...rest, text: cut(item.text), attachments: attachments?.length ? attachments : undefined, images: images?.length ? images : undefined }
    }
    case 'assistant': {
      if (item.streaming && !item.text) return null
      const { streaming: _streaming, ...rest } = item
      return { ...rest, text: cut(item.text), image: inline(item.image) ? undefined : item.image }
    }
    case 'incoming': {
      const { waiting: _waiting, ...rest } = item
      return { ...rest, text: cut(item.text) }
    }
    case 'tool': {
      const { args: _args, result: _result, ...rest } = item
      return { ...rest, status: item.status === 'running' ? 'done' : item.status }
    }
    case 'computer':
      return { ...item, status: item.status === 'working' || item.status === 'control' ? 'done' : item.status }
    case 'approval':
      return item.status === 'open' ? null : item
    case 'error':
      return { ...item, text: cut(item.text) }
    default:
      return item
  }
}

/** The newest `limit` messages of a chat, slimmed. */
export function slimItems(items: Item[], limit = CACHED_ITEMS): Item[] {
  const kept: Item[] = []
  for (const item of items) {
    const slim = slimItem(item)
    if (slim) kept.push(slim)
  }
  return kept.slice(-limit)
}

/** The chats worth keeping, the fullest copies first: Home's and the one open last, then every other bot's, so a chat
 *  opened right after a start has its messages at once instead of an empty page (KHA-154). */
export function snapshotKeys(home: string | undefined, lastOpen: string, others: string[] = []): string[] {
  return [...new Set([home, lastOpen, ...others].filter((key): key is string => !!key))]
}

/**
 * The snapshot of what the app shows now. A chat the PC has not answered for yet (still the copy from the last start)
 * keeps the items of `previous`, so a start that failed to connect doesn't empty the copy.
 */
export function buildSnapshot(input: {
  bots: Bot[]
  sections: string[]
  userName: string
  chats: Record<string, ChatState>
  keys: string[]
  lastOpen: string
  previous?: StartupSnapshot | null
  now?: number
}): StartupSnapshot {
  const chats: Record<string, Item[]> = {}
  for (const [at, key] of input.keys.entries()) {
    const chat = input.chats[key]
    const limit = at < FULL_CHATS ? CACHED_ITEMS : OTHER_ITEMS
    const items = chat?.loaded ? slimItems(chat.items, limit) : input.previous?.chats[key]?.slice(-limit)
    if (items?.length) chats[key] = items
  }
  const snapshot: StartupSnapshot = {
    v: VERSION, at: input.now ?? Date.now(), bots: input.bots, sections: input.sections, userName: input.userName, lastOpen: input.lastOpen, chats,
  }
  return fitSnapshot(snapshot)
}

/** Keeps the copy small: fewer messages per chat when it is large, then only the first chats, then none. */
export function fitSnapshot(snapshot: StartupSnapshot, maxChars = MAX_SNAPSHOT_CHARS): StartupSnapshot {
  if (JSON.stringify(snapshot).length <= maxChars) return snapshot
  const fewer = { ...snapshot, chats: Object.fromEntries(Object.entries(snapshot.chats).map(([key, items]) => [key, items.slice(-10)])) }
  if (JSON.stringify(fewer).length <= maxChars) return fewer
  const first = { ...fewer, chats: Object.fromEntries(Object.entries(fewer.chats).slice(0, FULL_CHATS)) }
  if (JSON.stringify(first).length <= maxChars) return first
  const none = { ...snapshot, chats: {} }
  return JSON.stringify(none).length <= maxChars ? none : { ...none, bots: [] }
}

/** The saved text, read back. Anything unexpected (another version, a damaged write) reads as no snapshot. */
export function parseSnapshot(raw: string | null | undefined): StartupSnapshot | null {
  if (!raw) return null
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object') return null
  const s = data as Partial<StartupSnapshot>
  if (s.v !== VERSION || !Array.isArray(s.bots) || !Array.isArray(s.sections) || !s.chats || typeof s.chats !== 'object') return null
  const bots = s.bots.filter((bot): bot is Bot => !!bot && typeof bot === 'object' && typeof (bot as Bot).profile === 'string')
  const chats: Record<string, Item[]> = {}
  for (const [key, items] of Object.entries(s.chats)) {
    if (!Array.isArray(items)) continue
    const valid = items.filter((item): item is Item => !!item && typeof item === 'object' && typeof (item as Item).id === 'string' && typeof (item as Item).kind === 'string')
    if (valid.length) chats[key] = valid
  }
  return {
    v: VERSION, at: typeof s.at === 'number' ? s.at : 0, bots, sections: s.sections.filter((x): x is string => typeof x === 'string'),
    userName: typeof s.userName === 'string' ? s.userName : '', lastOpen: typeof s.lastOpen === 'string' ? s.lastOpen : '', chats,
  }
}

/**
 * The cached chats put into the store, each as not loaded (so the normal load from the PC still runs and replaces it)
 * and idle (no spinner while the copy is on screen). A chat that already has messages (the PC was faster) is left alone.
 * Returns the new chats and, per chat key, the ids of the cached messages.
 */
export function hydrateChats(
  current: Record<string, ChatState>,
  snapshot: StartupSnapshot,
  empty: (key: string) => ChatState,
): { chats: Record<string, ChatState>; cached: Record<string, Set<string>> } {
  let chats = current
  const cached: Record<string, Set<string>> = {}
  for (const [key, items] of Object.entries(snapshot.chats)) {
    const existing = current[key]
    if (existing?.loaded || existing?.items.length) continue
    chats = { ...chats, [key]: { ...(existing ?? empty(key)), loaded: false, status: 'idle', items } }
    cached[key] = new Set(items.map((item) => item.id))
  }
  return { chats, cached }
}

/**
 * The PC's fresh messages in place of the cached copy. Cached messages never survive (no doubled bubbles, nothing
 * stale left "sending"); a fresh message the copy also had keeps the copy's id, so it stays in place on screen
 * instead of being drawn again. Messages added since the copy was shown (one you just sent) are merged as usual.
 * `reconcile` is the shared chat merge (app/src/lib/chat.ts), handed in to keep this file free of it.
 */
export function replaceCached(current: Item[], cachedIds: Set<string>, fresh: Item[], reconcile: (current: Item[], fresh: Item[], keepUnmatchedLive?: boolean) => Item[]): Item[] {
  const cached = current.filter((item) => cachedIds.has(item.id))
  const live = current.filter((item) => !cachedIds.has(item.id))
  // An unchanged fresh row can be the exact cached object. Filtering by reference
  // would erase it, including the last question and answer after an app update.
  const adopted = reconcile(cached, fresh, false)
  return reconcile(live, adopted)
}

/**
 * Reads, saves (after SAVE_DELAY_MS, the latest wins) and forgets the snapshot. `build` is asked at save time, so the
 * copy is what the app shows then; it returns null when there is nothing worth keeping (demo mode).
 */
export function createStartupCache(storage: SnapshotStorage, delayMs = SAVE_DELAY_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let last: StartupSnapshot | null = null
  /** What was written last, without its time: the roster is refreshed every 20 s and mostly hasn't changed. */
  let lastText = ''
  let generation = 0
  const write = async (snapshot: StartupSnapshot, at: number) => {
    last = snapshot
    const text = JSON.stringify({ ...snapshot, at: 0 })
    if (text === lastText) return
    try {
      await storage.setItem(STARTUP_CACHE_KEY, JSON.stringify(snapshot))
      // Forgotten while it was being written (Forget this PC right after a turn ended): remove it again.
      if (at !== generation) await storage.removeItem(STARTUP_CACHE_KEY)
      else lastText = text
    } catch (error) {
      console.warn('Startup cache: not saved', error)
    }
  }
  return {
    async read(): Promise<StartupSnapshot | null> {
      try {
        last = parseSnapshot(await storage.getItem(STARTUP_CACHE_KEY))
      } catch (error) {
        console.warn('Startup cache: not read', error)
        last = null
      }
      return last
    },
    /** The copy read or saved last (the store keeps a not-yet-loaded chat's messages from it). */
    get last(): StartupSnapshot | null {
      return last
    },
    schedule(build: (previous: StartupSnapshot | null) => StartupSnapshot | null): void {
      clearTimeout(timer)
      const at = generation
      timer = setTimeout(() => {
        timer = undefined
        if (at !== generation) return
        const snapshot = build(last)
        if (snapshot) void write(snapshot, at)
      }, delayMs)
    },
    /** Forget the copy (pairing forgotten, a new PC, demo mode); a save already waiting is dropped too. */
    async clear(): Promise<void> {
      clearTimeout(timer)
      timer = undefined
      generation += 1
      last = null
      lastText = ''
      try {
        await storage.removeItem(STARTUP_CACHE_KEY)
      } catch (error) {
        console.warn('Startup cache: not cleared', error)
      }
    },
  }
}

export type StartupCache = ReturnType<typeof createStartupCache>
