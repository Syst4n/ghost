/**
 * The main screen (Home, Bots, Canvas) registers here, so links from the Share Sheet, Siri, widgets and notifications
 * open a chat the same way a tap does: the main bot's chat is Home itself, any other bot's chat slides in over the
 * pages with the dock below it. Before, these links pushed a separate chat page, so a shared link landed there
 * instead of Home, and that page had no model chip (KHA-51, KHA-62).
 */
type Opener = (profile: string) => void

let opener: Opener | null = null

/** Set by the main screen while it is mounted; returns the cleanup. */
export function setMainOpener(next: Opener): () => void {
  opener = next
  return () => { if (opener === next) opener = null }
}

/** Open the chat on the main screen. False when the main screen isn't up (the caller pushes a chat page then). */
export function openOnMain(profile: string): boolean {
  if (!opener) return false
  opener(profile)
  return true
}
