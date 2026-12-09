/**
 * Where a bot's chat link lands while the app is already open (see +native-intent): close every sheet and page
 * that's open, back to the home list, then open that bot's chat, so the chat is never drawn inside a sheet.
 */
import { useEffect } from 'react'
import { View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useGroove } from '../lib/store'
import { firstTime } from '../lib/extensions'
import { openOnMain } from '../lib/mainScreen'

export default function OpenChat() {
  const { profile, id } = useLocalSearchParams<{ profile?: string; id?: string }>()
  useEffect(() => {
    const bot = profile ? decodeURIComponent(String(profile)) : ''
    if (router.canDismiss()) router.dismissAll()  // this screen goes too
    else router.replace('/')
    // A Siri link can arrive twice (see lib/extensions); open the chat once.
    if (!bot || !firstTime(id ? String(id) : undefined)) return
    // After the sheets have closed, like a tap on the bot in the list. Not cancelled on unmount: dismissAll
    // removes this screen before the timer fires.
    setTimeout(() => {
      useGroove.getState().openChat(bot)
      if (!openOnMain(bot)) router.push({ pathname: '/chat/[profile]', params: { profile: bot } })
    }, 350)
  }, [profile, id])
  return <View />
}
