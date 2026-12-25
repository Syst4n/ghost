/**
 * Soft grey shapes where the content will be while it loads, instead of a spinner or "Loading…" (Owner, 24 Dec 2026,
 * KHA-161). They breathe slowly, and wait a moment before they show, so a quick load never flashes them.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { Easing, FadeIn, ReduceMotion, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated'
import { useColors } from '../theme'

const WAIT = 180
/** A little darker than the light sheets' own grey, or the shapes don't show there. */
const LIGHT = '#d9d9de'
const show = FadeIn.duration(320).reduceMotion(ReduceMotion.System)

function Breathe({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  // A timer and not the animation's own delay: Reduce Motion skips that, and the shapes then flash on every open.
  const [late, setLate] = useState(false)
  useEffect(() => { const wait = setTimeout(() => setLate(true), WAIT); return () => clearTimeout(wait) }, [])
  const t = useSharedValue(1)
  useEffect(() => {
    t.value = withRepeat(withTiming(0.45, { duration: 1000, easing: Easing.inOut(Easing.quad) }), -1, true, undefined, ReduceMotion.System)
  }, [t])
  const breath = useAnimatedStyle(() => ({ opacity: t.value }))
  if (!late) return null
  return (
    <Animated.View entering={show} style={style} pointerEvents="none" accessible accessibilityLabel="Loading">
      <Animated.View style={breath}>{children}</Animated.View>
    </Animated.View>
  )
}

function Bar({ w, h = 12, r = h / 2, style }: { w: number | `${number}%`; h?: number; r?: number; style?: StyleProp<ViewStyle> }) {
  const colors = useColors()
  return <View style={[{ width: w, height: h, borderRadius: r, backgroundColor: colors.scheme === 'light' ? LIGHT : colors.surface2 }, style]} />
}

const WIDTHS = ['62%', '48%', '70%', '40%', '56%', '66%'] as const

/** A list on its way: a picture (or none) and two lines a row. */
export function SkeletonRows({ rows = 6, face = 40, round = true, style }: { rows?: number; face?: number; round?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <Breathe style={style}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={s.row}>
          {face > 0 && <Bar w={face} h={face} r={round ? face / 2 : 10} />}
          <View style={s.lines}><Bar w={WIDTHS[i % WIDTHS.length]!} /><Bar w={WIDTHS[(i + 3) % WIDTHS.length]!} h={10} /></View>
        </View>
      ))}
    </Breathe>
  )
}

/** A chat on its way: a few bubbles from the message box up. */
export function SkeletonChat({ bottom }: { bottom: number }) {
  return (
    <Breathe style={[s.chat, { paddingBottom: bottom }]}>
      <Bar w="58%" h={44} r={20} style={s.mine} />
      <Bar w="78%" h={96} r={20} style={s.gap} />
      <Bar w="44%" h={44} r={20} style={[s.mine, s.gap]} />
      <Bar w="70%" h={68} r={20} style={s.gap} />
    </Breathe>
  )
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, minHeight: 64 },
  lines: { flex: 1, gap: 9 },
  chat: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: 16 },
  mine: { alignSelf: 'flex-end' },
  gap: { marginTop: 14 },
})
