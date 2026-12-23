/**
 * The app's side of the widget, the Share Sheet and the Siri actions (targets/, native/GhostShortcuts.swift).
 * They can't reach the PC themselves, so the app keeps an App Group up to date: the bot list (with each bot's mascot
 * outline) and the bots' photos. In return it reads what the Share Sheet left in the group's inbox, and links Siri
 * handed over while the app was still starting.
 */
import { AppState, Platform } from 'react-native'
import Constants from 'expo-constants'
import { router } from 'expo-router'
import { Directory, File, Paths } from 'expo-file-system'
import { requireOptionalNativeModule } from 'expo'
import { PATHS, TILT } from '@shared/lib/avatarShapes'
import type { Bot } from '@shared/types'
import { isInboxId, pendingRoute, pickGroup, sharedBots } from './sharedBots'
import { hub } from './hub'
import { useGroove } from './store'
import { useRouter } from './router'

function signedGroups(): string[] {
  try {
    return Object.keys(Paths.appleSharedContainers ?? {})
  } catch {
    return []
  }
}
const GROUP: string = Platform.OS === 'ios' ? pickGroup(Constants.expoConfig?.extra?.appGroup ?? '', signedGroups()) : ''
// Only in an app build that has the widget's native module. An iPhone app installed before it gets this code as a
// cloud update (same runtime version) and must keep working: there the extensions just stay off (Owner, 7 Dec 2026).
type Storage = { set(key: string, value: string): void; get(key: string): string | null | undefined; remove(key: string): void }
type StorageClass = { new (group: string): Storage; reloadWidget(name?: string): void }
const ExtensionStorage: StorageClass | null = Platform.OS === 'ios' && requireOptionalNativeModule('ExtensionStorage')
  ? (require('@bacons/apple-targets') as { ExtensionStorage: StorageClass }).ExtensionStorage : null
const enabled = !!ExtensionStorage && !!GROUP
const storage = enabled && ExtensionStorage ? new ExtensionStorage(GROUP) : null

/** A link Siri left more than this long ago was already handled or is stale. */
const PENDING_MAX_AGE_S = 120
/** A second look for a link that was written a moment after the app came forward. */
const PENDING_RETRY_MS = 1200

function container(): Directory | null {
  if (!enabled) return null
  try {
    return Paths.appleSharedContainers[GROUP] ?? null
  } catch {
    return null
  }
}

/** Each bot's photo, saved where the widget and Share Sheet can read it; downloaded again only when it changed. */
async function savePhotos(bots: Bot[], dir: Directory): Promise<boolean> {
  const avatars = new Directory(dir, 'avatars')
  avatars.create({ intermediates: true, idempotent: true })
  const known = new File(avatars, 'sources.json')
  let sources: Record<string, string> = {}
  try {
    if (known.exists) sources = JSON.parse(known.textSync())
  } catch {
    sources = {}
  }
  const next: Record<string, string> = {}
  let all = true
  for (const bot of bots) {
    if (!bot.avatar) continue
    const target = new File(avatars, `${bot.profile}.img`)
    if (sources[bot.profile] === bot.avatar && target.exists) {
      next[bot.profile] = bot.avatar
      continue
    }
    try {
      await File.downloadFileAsync(hub.media(bot.avatar), target, { idempotent: true })
      next[bot.profile] = bot.avatar
    } catch (e) {
      all = false
      console.warn(`Widget photo for ${bot.profile} not saved:`, (e as Error).message)
    }
  }
  known.write(JSON.stringify(next))
  return all
}

let lastWritten = ''
/** Photos the PC didn't give are asked for again this many times. */
let photoRetries = 5

/** Write the bot list for the extensions and refresh the widgets, when it changed. */
export async function syncBots(bots: Bot[]): Promise<void> {
  if (!storage || !bots.length) return
  const list = sharedBots(bots, PATHS, TILT)
  const text = JSON.stringify(list)
  if (text === lastWritten) return
  lastWritten = text
  const dir = container()
  if (dir) {
    try {
      const all = await savePhotos(bots.filter((b) => list.some((s) => s.profile === b.profile)), dir)
      // A photo the PC didn't give yet (the app was still connecting) is tried again with the next roster.
      if (!all && lastWritten === text && photoRetries-- > 0) lastWritten = ''
    } catch (e) {
      console.warn('Widget photos not saved:', (e as Error).message)
    }
  }
  storage.set('bots', text)
  ExtensionStorage?.reloadWidget()
}

// ---------------------------------------------------------------- Share Sheet inbox

export interface InboxItem { text: string; files: { uri: string; name: string; mime: string }[] }

/** What the Share Sheet saved under inbox/<id>, or null when it's gone (already sent, or a stale link). */
export function readInbox(id: string): InboxItem | null {
  const dir = container()
  if (!dir || !isInboxId(id)) return null
  const folder = new Directory(dir, 'inbox', id)
  const manifest = new File(folder, 'share.json')
  if (!manifest.exists) return null
  try {
    const raw = JSON.parse(manifest.textSync()) as { text?: string; files?: { file: string; name: string; mime: string }[] }
    const files = (raw.files ?? [])
      .filter((f) => f.file && !f.file.includes('/'))
      .map((f) => ({ uri: new File(folder, f.file).uri, name: String(f.name).slice(0, 120), mime: String(f.mime) }))
    return { text: String(raw.text ?? '').slice(0, 8000), files }
  } catch {
    return null
  }
}

/** Moves what the Share Sheet saved into the app's own cache and empties the inbox, so the composer can upload the
 *  files at its own pace (with a thumbnail and a spinner) instead of the share screen waiting on the PC (KHA-50). */
export function takeInbox(id: string): InboxItem | null {
  const item = readInbox(id)
  if (!item) return null
  const files = item.files.map((f, i) => {
    try {
      const copy = new File(Paths.cache, `share-${id.slice(0, 8)}-${i}-${f.name.replace(/[^\w.-]+/g, '_')}`)
      if (copy.exists) copy.delete()
      // copySync: the async copy() was not awaited, so the inbox was emptied mid-copy and the photo came out blank.
      new File(f.uri).copySync(copy)
      return { ...f, uri: copy.uri }
    } catch (e) {
      console.warn('Shared file kept in the inbox:', (e as Error).message)
      return f
    }
  })
  if (files.every((f, i) => f.uri !== item.files[i]!.uri)) clearInbox(id)
  return { ...item, files }
}

export function clearInbox(id: string): void {
  const dir = container()
  if (!dir || !isInboxId(id)) return
  try {
    const folder = new Directory(dir, 'inbox', id)
    if (folder.exists) folder.delete()
  } catch (e) {
    console.warn('Shared files not cleaned up:', (e as Error).message)
  }
}

// ---------------------------------------------------------------- Links from Siri

const handled = new Set<string>()

/** Siri links carry an id; the same link may arrive twice (as a link and from the App Group), so run it once. */
export function firstTime(id: string | undefined): boolean {
  if (!id) return true
  if (handled.has(id)) return false
  handled.add(id)
  return true
}

/**
 * A share the extension already sent to a bot (groovebot://share?inbox=<id>&profile=<bot>): its text and files go
 * straight into that bot's composer and the chat opens, with no "Send to" sheet sliding in and out on the way
 * (9 Dec 2026). Returns where to go instead, or null for any other link (the share screen then picks the bot).
 */
export function receiveShare(path: string): string | null {
  const m = /(?:^|\/)share\/?\?(.*)$/.exec(path)
  if (!m) return null
  const q = new URLSearchParams(m[1])
  const inbox = q.get('inbox') ?? ''
  const profile = q.get('profile') ?? ''
  if (!inbox || !profile || !isInboxId(inbox) || !/^[\w.-]{1,80}$/.test(profile)) return null
  if (firstTime(inbox)) {
    const taken = takeInbox(inbox)
    if (taken) useGroove.getState().shareTo(profile, [], taken.text.slice(0, 8000), taken.files)
  }
  return `/open-chat?profile=${encodeURIComponent(profile)}`
}

function takePendingLink(): void {
  if (!storage) return
  const raw = storage.get('pendingLink')
  if (!raw) return
  storage.remove('pendingLink')
  const route = pendingRoute(raw, Date.now() / 1000, PENDING_MAX_AGE_S, handled)
  if (route) router.push((receiveShare(route) ?? route) as never)
}

/** The router's name and face for the Share Sheet's "Send to Sauron" (KHA-124). The face is a picture in the app
 *  (assets/sauron.png, drawn from the same helm), copied into the App Group once. */
let routerWritten = ''
async function syncRouter(name: string): Promise<void> {
  if (!storage) return
  if (name !== routerWritten) {
    routerWritten = name
    storage.set('router', JSON.stringify({ name }))
  }
  const dir = container()
  if (!dir) return
  try {
    const avatars = new Directory(dir, 'avatars')
    avatars.create({ intermediates: true, idempotent: true })
    const target = new File(avatars, '__router.img')
    if (target.exists) return
    const { Asset } = require('expo-asset') as typeof import('expo-asset')
    const asset = Asset.fromModule(require('../../assets/sauron.png'))
    await asset.downloadAsync()
    if (asset.localUri) new File(asset.localUri).copySync(target)
  } catch (e) {
    console.warn('Router picture for the Share Sheet not saved:', (e as Error).message)
  }
}

let started = false

/** Keep the extensions' bot list current and pick up Siri links that came in while the app was starting. */
export function startExtensions(): void {
  if (started || !enabled) return
  started = true
  let last: Bot[] = []
  useGroove.subscribe((state) => {
    if (state.bots === last) return
    last = state.bots
    void syncBots(state.bots)
  })
  void syncBots(useGroove.getState().bots)
  useRouter.subscribe((state) => void syncRouter(state.settings.name))
  void syncRouter(useRouter.getState().settings.name)
  // After the first screen is up, so the link opens over it rather than being replaced by it.
  // Twice: a widget button or control may write its link just after the app comes forward.
  const takeSoon = (first: number) => {
    setTimeout(takePendingLink, first)
    setTimeout(takePendingLink, first + PENDING_RETRY_MS)
  }
  takeSoon(800)
  AppState.addEventListener('change', (next) => {
    if (next === 'active') takeSoon(400)
  })
}
