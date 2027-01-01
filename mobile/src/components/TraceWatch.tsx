/** Test builds only (lib/chatTrace): the page on top, taps, and frames the screen itself drew late. */
import { useEffect } from 'react'
import { useSegments } from 'expo-router'
import type { GestureResponderEvent } from 'react-native'
import { useFrameCallback } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { LATE_MS, trace, traceUiGap } from '../lib/chatTrace'
import { touchWatch } from '../lib/perfLog'

export function TraceWatch() {
  // The names of the route files ("chat/[profile]"), never which bot.
  const route = (useSegments() as string[]).join('/') || 'home'
  useEffect(() => trace('route', undefined, undefined, undefined, route), [route])
  useFrameCallback((f) => {
    'worklet'
    const ms = f.timeSincePreviousFrame ?? 0
    if (ms > LATE_MS && ms < 5000) scheduleOnRN(traceUiGap, ms)
  })
  return null
}

/** The speed log's own watch on every touch, and the same touches in the trace. */
export const tracedTouches = {
  ...touchWatch,
  onTouchStart: (e: GestureResponderEvent) => { trace('touch', e.nativeEvent.pageX, e.nativeEvent.pageY); touchWatch.onTouchStart(e) },
  onTouchEnd: (e: GestureResponderEvent) => { trace('lift', e.nativeEvent.pageX, e.nativeEvent.pageY); touchWatch.onTouchEnd(e) },
}
