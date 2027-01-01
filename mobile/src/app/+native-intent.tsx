/**
 * Links from outside the app (an ntfy alert, a Shortcut) pass through here first. A bot's chat link goes to
 * open-chat, which closes whatever sheet is open (Settings, Library...) before the chat opens. Without this the chat
 * opened inside the Settings sheet (25 Nov 2026).
 */
import { receiveShare } from '../lib/extensions'
import { openWhenReady } from '../lib/mainScreen'
import { SELF_TEST, askSelfTest } from '../lib/selfTest'

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  // Test builds only: the self-test once more. The link means nothing in a normal build.
  if (SELF_TEST && /(?:^|\/)chat-test(?:$|[/?#])/.test(path)) { askSelfTest(); return '/' }
  // A share sent to a bot opens its chat directly. On a cold start Home isn't up yet: it opens the chat when it is.
  const shared = receiveShare(path)
  if (shared) {
    if (!initial) return shared
    openWhenReady(decodeURIComponent(shared.replace(/^.*profile=/, '')))
    return '/'
  }
  // A chat link: a bot's chat, or one of its threads ("profile~id", an ntfy alert about a thread). On a cold start the
  // main screen opens it over Threads once it is up, like a tap, instead of a separate chat page.
  const m = /(?:^|\/)chat\/([^/?#]+)/.exec(path)
  if (m && !initial) return `/open-chat?profile=${m[1]}`
  if (m) {
    openWhenReady(decodeURIComponent(m[1]))
    return '/'
  }
  return path
}
