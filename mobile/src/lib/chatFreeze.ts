/**
 * While the hold menu is up, the chat under it must not move. Opening the menu (a native sheet) takes the keyboard
 * down, and the chat used to follow: the box changed height, the list laid every row out again behind the dim and
 * rows drew over each other (Owner, 21 Dec 2026). The chat's scroll view reads this and freezes its keyboard
 * handling (react-native-keyboard-controller's `freeze`, made for "dismissing the keyboard to open a bottom
 * sheet"); the chat also skips its own scroll-to-bottom while it is set.
 */
import { makeMutable } from 'react-native-reanimated'

export const chatFrozen = makeMutable(false)

let thaw: ReturnType<typeof setTimeout> | null = null

export function freezeChat(on: boolean) {
  if (thaw) { clearTimeout(thaw); thaw = null }
  if (on) { chatFrozen.value = true; return }
  // Let the menu finish sliding away and the keyboard settle before the chat follows it again.
  thaw = setTimeout(() => { chatFrozen.value = false; thaw = null }, 350)
}

/** Try again sends from the menu itself: the chat follows the new question at once, not after the wait above (KHA-161). */
export function thawChat() {
  if (thaw) { clearTimeout(thaw); thaw = null }
  chatFrozen.value = false
}
