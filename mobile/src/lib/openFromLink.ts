/**
 * Links from Siri, widgets and Control Center open a bot's chat the same way: close whatever sheet is open, back to
 * the home list, then open the chat like a tap on the bot would (see open-chat.tsx for why).
 */
import { router } from 'expo-router'
import { useGroove } from './store'
import { openOnMain } from './mainScreen'

/** Let the sheets finish closing before the chat slides in. */
const AFTER_DISMISS_MS = 350

export function openChatFromLink(profile: string, then?: () => void): void {
  // dismissAll closes only the pages inside Settings when one of them is open; this closes the Settings sheet too.
  if (router.canDismiss()) router.dismissTo('/')
  else router.replace('/')
  if (!profile) return
  setTimeout(() => {
    useGroove.getState().openChat(profile)
    if (!openOnMain(profile)) router.push({ pathname: '/chat/[profile]', params: { profile } })
    then?.()
  }, AFTER_DISMISS_MS)
}
