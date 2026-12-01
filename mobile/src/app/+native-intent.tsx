/**
 * Links from outside the app (an ntfy alert, a Shortcut) pass through here first. A bot's chat link goes to
 * open-chat, which closes whatever sheet is open (Settings, Library...) before the chat opens. Without this the chat
 * opened inside the Settings sheet (25 Nov 2026).
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  const m = /(?:^|\/)chat\/([^/?#]+)/.exec(path)
  if (m && !initial) return `/open-chat?profile=${m[1]}`
  return path
}
