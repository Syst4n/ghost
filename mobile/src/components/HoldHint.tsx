/**
 * "Release to send" / "Release to cancel" over the message box while the mic is held, as in the Claude and ChatGPT
 * apps (Owner's screen recordings, 9 Dec 2026): a soft dark cloud rises behind the box with the words, the words turn
 * red when the finger leaves the box upward, and it all sinks away when the finger lifts.
 */
import { useEffect, useState } from 'react'
import { StyleSheet } from 'react-native'
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg'
import Animated, { Easing, interpolateColor, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { useColors } from '../theme'

export type HoldHintState = 'send' | 'cancel' | null

const IN = { duration: 260, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System }
const OUT = { duration: 180, easing: Easing.in(Easing.quad), reduceMotion: ReduceMotion.System }
const SWAP = { duration: 160 }

/** Height of the glow above the middle of the box. */
const GLOW = 330

/** `center`: how far the middle of the message box is from the bottom of the dock; `half`: half the box's height. */
export function HoldHint({ hint, center, half }: { hint: HoldHintState; center: number; half: number }) {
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
  // A glow that is darkest at the box and eases out to nothing in every direction (no edge to see, 9 Dec 2026), so the chat dims behind it rather than
  // being covered by a shape (the solid cloud looked cheap, 9 Dec 2026).
  return (
    <Animated.View pointerEvents="none" style={[s.wrap, { bottom: center, height: GLOW }, cloud]}>
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <RadialGradient id="holdGlow" cx="50%" cy="100%" rx="50%" ry="100%" fx="50%" fy="100%">
            <Stop offset="0" stopColor={colors.hintCloud} stopOpacity={0.94} />
            <Stop offset="0.25" stopColor={colors.hintCloud} stopOpacity={0.9} />
            <Stop offset="0.45" stopColor={colors.hintCloud} stopOpacity={0.78} />
            <Stop offset="0.6" stopColor={colors.hintCloud} stopOpacity={0.6} />
            <Stop offset="0.72" stopColor={colors.hintCloud} stopOpacity={0.42} />
            <Stop offset="0.82" stopColor={colors.hintCloud} stopOpacity={0.24} />
            <Stop offset="0.9" stopColor={colors.hintCloud} stopOpacity={0.11} />
            <Stop offset="0.96" stopColor={colors.hintCloud} stopOpacity={0.03} />
            <Stop offset="1" stopColor={colors.hintCloud} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#holdGlow)" />
      </Svg>
      <Animated.Text style={[s.text, { bottom: half + 36 }, text]}>{words === 'cancel' ? 'Release to cancel' : 'Release to send'}</Animated.Text>
    </Animated.View>
  )
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: -40, right: -40, alignItems: 'center' },
  text: { position: 'absolute', fontSize: 17, fontWeight: '400', letterSpacing: -0.2 },
})
