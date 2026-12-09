/**
 * Links from outside the app (an ntfy alert, a Shortcut) pass through here first. A bot's chat link goes to
 * open-chat, which closes whatever sheet is open (Settings, Library...) before the chat opens. Without this the chat
 * opened inside the Settings sheet (25 Nov 2026).
 */
import { receiveShare } from '../lib/extensions'
import { openWhenReady } from '../lib/mainScreen'

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  // A share sent to a bot opens its chat directly. On a cold start Home isn't up yet: it opens the chat when it is.
  const shared = receiveShare(path)
  if (shared) {
    if (!initial) return shared
    openWhenReady(decodeURIComponent(shared.replace(/^.*profile=/, '')))
    return '/'
  }
  const m = /(?:^|\/)chat\/([^/?#]+)/.exec(path)
  if (m && !initial) return `/open-chat?profile=${m[1]}`
  return path
}
