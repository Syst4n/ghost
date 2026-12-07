/**
 * The widget's Ask, Speak, Camera and Photo buttons and the Control Center controls land here as
 * groovebot://compose?profile=…&mode=type|voice|camera|photo&id=…: open that bot's chat with the keyboard up, the mic
 * recording, the camera or the photo library open.
 */
import { useEffect } from 'react'
import { View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useGroove } from '../lib/store'
import { firstTime } from '../lib/extensions'
import { isComposeMode, requestCompose } from '../lib/composeRequest'
import { openChatFromLink } from '../lib/openFromLink'

export default function Compose() {
  const { profile, mode, id } = useLocalSearchParams<{ profile?: string; mode?: string; id?: string }>()
  useEffect(() => {
    const fresh = firstTime(id ? String(id) : undefined)
    // No bot named (a control set up before choosing one): the first bot in the list.
    const bot = String(profile || '') || useGroove.getState().bots.find((b) => !b.hidden)?.profile || ''
    // The same link a second time (see lib/extensions): just step off this empty screen.
    if (!fresh) return void (router.canGoBack() ? router.back() : router.replace('/'))
    openChatFromLink(bot, () => {
      if (bot) requestCompose(bot, isComposeMode(mode) ? mode : 'type')
    })
  }, [profile, mode, id])
  return <View />
}
