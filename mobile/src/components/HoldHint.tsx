/**
 * "Release to send" / "Release to cancel" over the message box while the mic is held, as in the Claude and ChatGPT
 * apps (Owner's screen recordings, 9 Dec 2026): a soft dark cloud rises behind the box with the words, the words turn
 * red when the finger leaves the box upward, and it all sinks away when the finger lifts.
 */
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { Easing, interpolateColor, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { useColors } from '../theme'

export type HoldHintState = 'send' | 'cancel' | null

const IN = { duration: 260, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System }
const OUT = { duration: 180, easing: Easing.in(Easing.quad), reduceMotion: ReduceMotion.System }
const SWAP = { duration: 160 }

export function HoldHint({ hint, bottom }: { hint: HoldHintState; bottom: number }) {
  const colors = useColors()
  // The last words stay while it sinks away.
  const [words, setWords] = useState<'send' | 'cancel'>('send')
  const shown = useSharedValue(0)
  const cancel = useSharedValue(0)
  useEffect(() => {
    if (hint) setWords(hint)
    shown.value = withTiming(hint ? 1 : 0, hint ? IN : OUT)
    cancel.value = withTiming(hint === 'cancel' ? 1 : 0, SWAP)
  }, [hint, shown, cancel])

  const cloud = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateY: (1 - shown.value) * 28 }, { scale: 0.88 + shown.value * 0.12 }],
  }))
  const text = useAnimatedStyle(() => ({
    color: interpolateColor(cancel.value, [0, 1], [colors.text2, colors.dangerText]),
    transform: [{ translateY: (1 - shown.value) * 10 }],
  }))
  return (
    <Animated.View pointerEvents="none" style={[s.wrap, { bottom }, cloud]}>
      <View style={[s.cloud, { backgroundColor: colors.hintCloud, shadowColor: colors.hintCloud }]} />
      <Animated.Text style={[s.text, text]}>{words === 'cancel' ? 'Release to cancel' : 'Release to send'}</Animated.Text>
    </Animated.View>
  )
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, height: 190, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 30 },
  // Soft edges: a wide shadow of its own colour blurs the shape into the background.
  cloud: {
    position: 'absolute', left: 14, right: 14, top: 36, bottom: -70, borderRadius: 120,
    shadowOpacity: 1, shadowRadius: 36, shadowOffset: { width: 0, height: 0 },
  },
  text: { fontSize: 17, fontWeight: '400' },
})
