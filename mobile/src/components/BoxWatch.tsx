/** Test builds only (lib/chatTrace): the keyboard's height as the app was told, and where the message box ended up, to
 *  find why it stood above its place until the chat was opened again (Owner, 30 Dec 2026). Sits inside the box. */
import { useCallback, useEffect, useRef, type ComponentRef } from 'react'
import { View } from 'react-native'
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller'
import { useAnimatedReaction } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { trace } from '../lib/chatTrace'

const STILL_MS = 700

export function BoxWatch() {
  const { height } = useReanimatedKeyboardAnimation()
  const view = useRef<ComponentRef<typeof View>>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const moved = useCallback((h: number) => {
    trace('keys', -h)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => view.current?.measureInWindow((_x, y, _w, tall) => trace('place', y, tall)), STILL_MS)
  }, [])
  useAnimatedReaction(() => height.value, (now, before) => {
    if (now !== before) scheduleOnRN(moved, now)
  })
  useEffect(() => () => clearTimeout(timer.current), [])
  return <View ref={view} collapsable={false} pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: 1 }} />
}
