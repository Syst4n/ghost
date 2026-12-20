/** App updates from the hub, like Grok Bot: when a newer version is on the PC the app pops up "New update
 *  available", one tap on Update downloads it and restarts. Settings shows the same state and a "Check now" row.
 *  The hub publishes updates with expo-updates (hub/groove_hub/phone_updates.py); this file only asks it.
 *  Only Owner decides (since 0.1.5): the hub hands a new update to the phone only after Update is tapped here,
 *  which releases it with his token. Until then the phone keeps what it runs. */
import { create } from 'zustand'
import { AppState } from 'react-native'
import * as Updates from 'expo-updates'
import { APP_VERSION } from '@shared/lib/releases'
import { hub } from './hub'
import { canOfferUpdate } from './updateVersion'

export type UpdateState = 'off' | 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'current' | 'error'

interface UpdateStore {
  state: UpdateState
  /** What the new version brings, from the hub (commit titles), when it says. */
  notes: string[]
  /** The waiting update's version number ("0.3.6"), when the hub says. */
  version: string
  /** Send to iPhone was tapped on the PC for this update. */
  fromPc: boolean
  error: string
  checkedAt: number
  /** The pop-up was closed with Later: Settings and the small pill still offer it. */
  dismissed: boolean
  check: (quiet?: boolean) => Promise<void>
  install: () => Promise<void>
  dismiss: () => void
}

const CHECK_EVERY_MS = 10 * 60 * 1000
export const updatesOn = !__DEV__ && Updates.isEnabled

interface HubUpdate { id: string; createdAt: string; notes?: string[]; version?: string }
interface HubView {
  approval?: boolean; runtimeVersion?: string; latest: HubUpdate | null; released: HubUpdate | null
  sent?: { at: number; by: string } | null
}
/** The newest update on the PC that this phone doesn't run yet, when the hub asks for approval first. */
let waiting: HubUpdate | null = null
/** It was already let out to the phone (Send to iPhone on the PC): Update doesn't release it again. */
let given = false

function notesOf(manifest: unknown): string[] {
  const extra = (manifest as { extra?: { groove?: { notes?: unknown } } } | undefined)?.extra?.groove?.notes
  return Array.isArray(extra) ? extra.filter((n): n is string => typeof n === 'string' && !!n.trim()).slice(0, 6) : []
}

function versionOf(manifest: unknown): string {
  const version = (manifest as { extra?: { groove?: { version?: unknown } } } | undefined)?.extra?.groove?.version
  return typeof version === 'string' ? version : ''
}

export const useUpdates = create<UpdateStore>((set, get) => ({
  state: updatesOn ? 'idle' : 'off',
  notes: [],
  version: '',
  fromPc: false,
  error: '',
  checkedAt: 0,
  dismissed: false,

  check: async (quiet = false) => {
    const { state } = get()
    if (!updatesOn || state === 'checking' || state === 'downloading' || state === 'ready') return
    set({ state: 'checking', error: '' })
    try {
      // `?running=` tells the PC which update this phone runs, so its Settings can show the iPhone's version.
      const query = Updates.updateId ? `?running=${encodeURIComponent(Updates.updateId)}` : ''
      const view = await hub.rest<HubView>(`/api/phone-update${query}`).catch(() => null)
      if (view?.approval && (!view.runtimeVersion || view.runtimeVersion === Updates.runtimeVersion)) {
        const newest = view.latest
        const running = Updates.updateId
        const runningAt = Updates.createdAt?.getTime() ?? 0
        const previous = waiting?.id
        const offeredAt = newest ? Date.parse(newest.createdAt) : 0
        // A same-version update still needs to be newer than this build (KHA-56).
        waiting = newest && newest.id !== running && offeredAt > runningAt &&
          canOfferUpdate(newest.version, APP_VERSION, offeredAt, runningAt) ? newest : null
        given = !!waiting && view.released?.id === waiting.id
        if (waiting) set({ state: 'available', notes: (waiting.notes ?? []).slice(0, 6), version: waiting.version ?? '', fromPc: given && view.sent?.by === 'pc',
          checkedAt: Date.now(), dismissed: quiet && waiting.id === previous ? get().dismissed : false })
        else set({ state: 'current', version: '', fromPc: false, checkedAt: Date.now() })
        return
      }
      waiting = null
      const found = await Updates.checkForUpdateAsync()
      if (found.isAvailable && canOfferUpdate(
        versionOf(found.manifest), APP_VERSION,
        Date.parse((found.manifest as { createdAt?: string }).createdAt ?? ''),
        Updates.createdAt?.getTime() ?? 0,
      )) {
        set({ state: 'available', notes: notesOf(found.manifest), version: versionOf(found.manifest), fromPc: false, checkedAt: Date.now(), dismissed: quiet ? get().dismissed : false })
      } else {
        set({ state: 'current', checkedAt: Date.now(), version: '', fromPc: false })
      }
    } catch (e) {
      // No Tailscale or the PC is off: quiet checks say nothing, a tap in Settings shows why.
      set({ state: quiet ? 'idle' : 'error', error: quiet ? '' : (e as Error).message, checkedAt: Date.now() })
    }
  },

  install: async () => {
    if (!updatesOn || ['downloading', 'ready', 'checking'].includes(get().state)) return
    set({ state: 'downloading', error: '' })
    try {
      // Owner's tap is the OK: the hub now offers this update to the phone.
      if (waiting && !given) await hub.rest('/api/phone-update/release', { id: waiting.id })
      const got = await Updates.fetchUpdateAsync()
      if (!got.isNew) {
        set({ state: 'current' })
        return
      }
      set({ state: 'ready' })
      await Updates.reloadAsync()
    } catch (e) {
      set({ state: 'error', error: (e as Error).message })
    }
  },

  dismiss: () => set({ dismissed: true }),
}))

/** Checks on launch and whenever the app comes back to the front (at most every 10 minutes). */
export function watchUpdates(): () => void {
  if (!updatesOn) return () => {}
  const run = () => {
    const { checkedAt, check } = useUpdates.getState()
    if (Date.now() - checkedAt >= CHECK_EVERY_MS) void check(true)
  }
  const connected = hub.onConnection((state) => { if (state === 'open') run() })
  const updated = hub.on((event) => { if (event.type === 'phone-update' && AppState.currentState === 'active') void useUpdates.getState().check(true) })
  const sub = AppState.addEventListener('change', (s) => { if (s === 'active') run() })
  return () => { connected(); updated(); sub.remove() }
}

/** "Version 0.1.4 · update from 17 Nov, 13:40" for Settings. */
export function versionLine(appVersion: string): string {
  const when = Updates.createdAt && !Updates.isEmbeddedLaunch ? Updates.createdAt : null
  const stamp = when ? when.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
  return stamp ? `${appVersion} · update from ${stamp}` : appVersion
}
