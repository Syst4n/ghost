/**
 * Pure helpers for the widget, Share Sheet and Siri bridge (lib/extensions.ts), kept free of React Native so
 * mobile/tests can run them in plain Node.
 */
import type { Bot } from '@shared/types'

/** What the extensions read for each bot (targets/_shared/GhostShared.swift, GhostBotInfo). */
export interface SharedBot { profile: string; name: string; role: string; color: string; path: string; tilt: number; photo: boolean }

export const MAX_SHARED_BOTS = 40

/**
 * The App Group to write to: the one this build was signed with. The app's config names it too, but an update made on
 * the PC carries the PC's config, so a Mac build with its own bundle id had the app writing the bots to a group that
 * doesn't exist, and the Dynamic Island drew a plain dot (Owner, 22 Dec 2026).
 */
export function pickGroup(fromConfig: string, signed: string[]): string {
  return signed.includes(fromConfig) ? fromConfig : signed.find((g) => g.startsWith('group.')) ?? fromConfig
}

/** Visible bots, featured first then in list order, with the mascot outline each one is drawn with. */
export function sharedBots(
  bots: Pick<Bot, 'profile' | 'name' | 'role' | 'color' | 'shape' | 'avatar' | 'hidden' | 'featured' | 'order'>[],
  paths: Record<string, string>,
  tilts: Record<string, number>,
): SharedBot[] {
  const fallback = paths.pebble ?? ''
  return bots
    .filter((b) => !b.hidden)
    .sort((a, b) => Number(b.featured) - Number(a.featured) || a.order - b.order)
    .slice(0, MAX_SHARED_BOTS)
    .map((b) => ({
      profile: b.profile,
      // Swift reads the list strictly: one missing value would lose every bot.
      name: b.name || b.profile,
      role: b.role || '',
      color: b.color || '#905AFB',
      path: paths[b.shape] ?? fallback,
      tilt: tilts[b.shape] ?? 0,
      photo: !!b.avatar,
    }))
}

/** A link Siri left in the App Group, as an app route ("/ask?…"), or null when it's stale, foreign or already run. */
export function pendingRoute(raw: string, nowSeconds: number, maxAgeSeconds: number, handled: Set<string>): string | null {
  let pending: { url?: unknown; at?: unknown }
  try {
    pending = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof pending.url !== 'string' || typeof pending.at !== 'number') return null
  if (nowSeconds - pending.at > maxAgeSeconds || pending.at - nowSeconds > maxAgeSeconds) return null
  const parsed = /^groovebot:\/\/([\w-]+)\/?\?(.*)$/.exec(pending.url)
  if (!parsed) return null
  const id = new URLSearchParams(parsed[2]).get('id')
  if (id && handled.has(id)) return null
  return `/${parsed[1]}?${parsed[2]}`
}

/** Inbox folders are named by the share extension with a lowercase UUID. */
export const isInboxId = (id: string) => /^[\w-]{8,64}$/.test(id)
