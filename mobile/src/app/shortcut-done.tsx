/**
 * Where Shortcuts sends you back after a shortcut card ran (groovebot://shortcut-done, the card's x-success).
 * The deep link opens this empty screen on top of the chat; it steps straight back so you land where you were.
 */
import { useEffect } from 'react'
import { View } from 'react-native'
import { router } from 'expo-router'

export default function ShortcutDone() {
  useEffect(() => {
    if (router.canGoBack()) router.back()
    else router.replace('/')
  }, [])
  return <View />
}
