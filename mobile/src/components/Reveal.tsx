/**
 * Swipe left anywhere in a chat to slide the messages over and read their times, as in Messages and
 * Grok Bot; let go and they glide back. The chat owns one shared value; each bubble reads it.
 */
import { createContext, useContext, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { Easing, ReduceMotion, interpolate, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import { themedStyles } from '../theme'

const WIDTH = 62
const RevealContext = createContext<SharedValue<number> | null>(null)

export function RevealTimes({ children }: { children: ReactNode }) {
  const reveal = useSharedValue(0)
  const pan = usePanGesture({
    // Only a leftward drag starts it; any vertical move first leaves the list scrolling as usual.
    activeOffsetX: [-14, 10000],
    failOffsetY: [-12, 12],
    onUpdate: (e) => {
      'worklet'
      const x = Math.max(0, -e.translationX)
      reveal.value = x < WIDTH ? x : WIDTH + (x - WIDTH) * 0.15
    },
    onFinalize: () => {
      'worklet'
      reveal.value = withTiming(0, { duration: 240, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System })
    },
  })
  return (
    <RevealContext.Provider value={reveal}>
      <GestureDetector gesture={pan}>
        <View style={{ flex: 1 }}>{children}</View>
      </GestureDetector>
    </RevealContext.Provider>
  )
}

export function Timed({ ts, children }: { ts?: number; children: ReactNode }) {
  const s = useStyles()
  const reveal = useContext(RevealContext)
  const row = useAnimatedStyle(() => ({ transform: [{ translateX: -(reveal?.value ?? 0) }] }))
  const time = useAnimatedStyle(() => {
    const r = reveal?.value ?? 0
    return { opacity: interpolate(r, [10, WIDTH], [0, 1], 'clamp'), transform: [{ translateX: WIDTH - Math.min(r, WIDTH) }] }
  })
  if (!reveal) return <>{children}</>
  return (
    <View>
      <Animated.View style={row}>{children}</Animated.View>
      {ts ? (
        <Animated.Text style={[s.time, time]} pointerEvents="none">
          {new Date(ts * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        </Animated.Text>
      ) : null}
    </View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  time: { position: 'absolute', right: -6, bottom: 10, width: WIDTH, textAlign: 'right', color: colors.text4, fontSize: 12, fontWeight: '500' },
}))
