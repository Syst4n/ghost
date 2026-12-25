/** Shared motion: a calm press for rows and cards, and timings that follow Reduce Motion. */
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { softTiming } from '../lib/soft'

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

/** Ghost Bot's press: shrink a little and dim, ease back on release with no bounce. */
export function PressScale({ children, style, scaleTo = 0.97, ...rest }: Omit<PressableProps, 'style' | 'children'> & { children: ReactNode; style?: StyleProp<ViewStyle>; scaleTo?: number }) {
  const pressed = useSharedValue(0)
  // A dimmed button (off for now) stays dimmed: the press's own opacity replaced the one in `style` (KHA-159).
  const base = Number(StyleSheet.flatten(style)?.opacity ?? 1)
  const anim = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - (1 - scaleTo) * pressed.value }],
    opacity: base * (1 - 0.18 * pressed.value),
  }))
  return (
    <AnimatedPressable
      {...rest}
      onPressIn={(e) => { pressed.value = withTiming(1, softTiming(160)); rest.onPressIn?.(e) }}
      onPressOut={(e) => { pressed.value = withTiming(0, softTiming(340)); rest.onPressOut?.(e) }}
      style={[style, anim]}>
      {children}
    </AnimatedPressable>
  )
}

/** The roster/search crossfade: 180 ms, cubic ease-in-out (the timing found in the Android study). */
export const crossfade = { duration: 180, easing: Easing.inOut(Easing.cubic), reduceMotion: ReduceMotion.System }
