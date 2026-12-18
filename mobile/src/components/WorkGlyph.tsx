/**
 * The animated working states on the iPhone (KHA-120), the same motions as the Mac (app/src/styles/work.css):
 * an orb that breathes while the bot thinks, a turning globe while it browses, a spark between two dots while it
 * asks a teammate, rising dots while it writes, an arc for any other step. Owner, 18 Dec 2026: focus on the
 * animations, not the words. Everything follows Reduce Motion.
 */
import { useEffect, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { Easing, FadeIn, ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming, type SharedValue } from 'react-native-reanimated'
import { MODE_WORD, workMode, type WorkMode } from '@shared/lib/workMode'
import { useGroove } from '../lib/store'
import { useColors, themedStyles } from '../theme'

const RM = ReduceMotion.System
const smooth = Easing.inOut(Easing.sin)

/** A value going 0 → 1 → 0 forever, `ms` per round, starting after `delay`. */
function useLoop(ms: number, delay = 0, back = true): SharedValue<number> {
  const v = useSharedValue(0)
  useEffect(() => {
    const round = back
      ? withSequence(withTiming(1, { duration: ms / 2, easing: smooth }), withTiming(0, { duration: ms / 2, easing: smooth }))
      : withTiming(1, { duration: ms, easing: Easing.linear })
    v.value = withDelay(delay, withRepeat(round, -1, false, undefined, RM))
  }, [v, ms, delay, back])
  return v
}

function Thinking({ color }: { color: string }) {
  const s = useStyles()
  const p = useLoop(1800)
  const h = useLoop(1800, 0, false)
  const orb = useAnimatedStyle(() => ({ opacity: 0.75 + 0.25 * p.value, transform: [{ scale: 0.78 + 0.27 * p.value }] }))
  const halo = useAnimatedStyle(() => ({ opacity: 0.35 * (1 - h.value), transform: [{ scale: 0.9 + 1.4 * h.value }] }))
  return <View style={s.box}><Animated.View style={[s.orb, { backgroundColor: color }, halo]} /><Animated.View style={[s.orb, { backgroundColor: color }, orb]} /></View>
}

function Browsing({ color }: { color: string }) {
  const s = useStyles()
  const p = useLoop(1600)
  const meridian = useAnimatedStyle(() => ({ transform: [{ scaleX: 1 - 0.92 * p.value }] }))
  return (
    <View style={s.box}>
      <View style={[s.globe, { borderColor: color, opacity: 0.9 }]} />
      <Animated.View style={[s.globe, { borderColor: color, opacity: 0.65 }, meridian]} />
      <View style={[s.equator, { backgroundColor: color }]} />
    </View>
  )
}

function Asking({ color }: { color: string }) {
  const s = useStyles()
  const p = useLoop(1600)
  const a = useLoop(1600)
  const b = useLoop(1600, 800)
  const spark = useAnimatedStyle(() => ({ transform: [{ translateX: 16 * p.value }] }))
  const nodeA = useAnimatedStyle(() => ({ opacity: 0.45 + 0.55 * a.value, transform: [{ scale: 1 + 0.25 * a.value }] }))
  const nodeB = useAnimatedStyle(() => ({ opacity: 0.45 + 0.55 * b.value, transform: [{ scale: 1 + 0.25 * b.value }] }))
  return (
    <View style={s.box}>
      <Animated.View style={[s.node, { left: 0, backgroundColor: color }, nodeA]} />
      <Animated.View style={[s.node, { right: 0, backgroundColor: color }, nodeB]} />
      <Animated.View style={[s.spark, { backgroundColor: color, shadowColor: color }, spark]} />
    </View>
  )
}

function Dot({ phase, color, size }: { phase: SharedValue<number>; color: string; size: number }) {
  const style = useAnimatedStyle(() => ({ opacity: 0.4 + 0.6 * phase.value, transform: [{ translateY: -3 * phase.value }] }))
  return <Animated.View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }, style]} />
}

function Typing({ color, small }: { color: string; small?: boolean }) {
  const s = useStyles()
  const a = useLoop(1200)
  const b = useLoop(1200, 150)
  const c = useLoop(1200, 300)
  const size = small ? 3.5 : 4.5
  return <View style={[s.box, s.row, small && s.small]}><Dot phase={a} color={color} size={size} /><Dot phase={b} color={color} size={size} /><Dot phase={c} color={color} size={size} /></View>
}

function Working({ color }: { color: string }) {
  const s = useStyles()
  const p = useLoop(900, 0, false)
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${360 * p.value}deg` }] }))
  return (
    <View style={s.box}>
      <View style={[s.arc, { position: 'absolute', borderColor: color, opacity: 0.22 }]} />
      <Animated.View style={[s.arc, { borderColor: 'transparent', borderTopColor: color }, spin]} />
    </View>
  )
}

/** Just the motion. */
export function WorkGlyph({ mode, color, small }: { mode: WorkMode; color?: string; small?: boolean }) {
  const colors = useColors()
  const tint = color ?? colors.text2
  const shapes: Record<WorkMode, ReactNode> = {
    thinking: <Thinking color={tint} />, browsing: <Browsing color={tint} />, asking: <Asking color={tint} />,
    typing: <Typing color={tint} small={small} />, working: <Working color={tint} />,
  }
  return <Animated.View key={mode} entering={FadeIn.duration(200).reduceMotion(RM)}>{shapes[mode]}</Animated.View>
}

/** The motion in a small pill, with one short word (or a rare longer note, such as a long chat being summarized). */
export function WorkIndicator({ mode, color, note }: { mode: WorkMode; color?: string; note?: string }) {
  const s = useStyles()
  const word = note || MODE_WORD[mode]
  return (
    <Animated.View entering={FadeIn.duration(180).reduceMotion(RM)} style={s.pill} accessibilityRole="text" accessibilityLabel={word}>
      <WorkGlyph mode={mode} color={color} />
      <Animated.Text key={mode} entering={FadeIn.duration(220).reduceMotion(RM)} style={s.word} numberOfLines={1}>{word}</Animated.Text>
    </Animated.View>
  )
}

/** An avatar that breathes while its bot works, and grows a little when `grow` is set (KHA-120). */
export function BreathingAvatar({ working, grow = 1, children }: { working: boolean; grow?: number; children: ReactNode }) {
  const breath = useSharedValue(0)
  const up = useSharedValue(0)
  useEffect(() => {
    up.value = withSpring(working ? 1 : 0, { damping: 14, stiffness: 160, mass: 0.8, reduceMotion: RM })
    breath.value = working
      ? withRepeat(withSequence(withTiming(1, { duration: 1300, easing: smooth }), withTiming(0, { duration: 1300, easing: smooth })), -1, false, undefined, RM)
      : withTiming(0, { duration: 300, reduceMotion: RM })
  }, [working, breath, up])
  const style = useAnimatedStyle(() => ({ transform: [{ scale: (1 + (grow - 1) * up.value) * (1 + 0.06 * breath.value) }] }))
  return <Animated.View style={style}>{children}</Animated.View>
}

/** Typing dots on the corner of a bot's avatar while it writes. */
export function TypingBadge({ left }: { left?: boolean }) {
  const s = useStyles()
  const colors = useColors()
  return (
    <Animated.View entering={FadeIn.duration(200).reduceMotion(RM)} style={[s.badge, left && s.badgeLeft]} pointerEvents="none">
      <WorkGlyph mode="typing" color={colors.text2} small />
    </Animated.View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  box: { width: 22, height: 16, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', gap: 3 },
  small: { width: 18, height: 10, gap: 2 },
  orb: { position: 'absolute', width: 9, height: 9, borderRadius: 4.5 },
  globe: { position: 'absolute', width: 14, height: 14, borderRadius: 7, borderWidth: 1.5 },
  equator: { position: 'absolute', width: 14, height: 1.5, opacity: 0.45 },
  node: { position: 'absolute', top: 5.5, width: 5, height: 5, borderRadius: 2.5 },
  spark: { position: 'absolute', left: 1, top: 6, width: 4, height: 4, borderRadius: 2, shadowOpacity: 0.9, shadowRadius: 3, shadowOffset: { width: 0, height: 0 } },
  arc: { width: 13, height: 13, borderRadius: 6.5, borderWidth: 1.5 },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', height: 32, paddingLeft: 9, paddingRight: 13, borderRadius: 16,
    backgroundColor: colors.bubbleTop, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.bubbleBorder,
  },
  word: { color: colors.text3, fontSize: 13, fontWeight: '500' },
  badge: {
    position: 'absolute', right: -3, bottom: -2, height: 15, paddingHorizontal: 3, borderRadius: 8, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surface2, borderWidth: 1.5, borderColor: colors.bg,
  },
  badgeLeft: { right: undefined, left: -2, bottom: 0 },
}))

/** A bot's avatar that shows its working state: breathing while it works, typing dots while it writes. */
export function WorkingAvatar({ profile, children, badgeLeft }: { profile: string; children: ReactNode; badgeLeft?: boolean }) {
  const mode = useGroove((st) => workMode(st.chats[profile]))
  return (
    <View>
      <BreathingAvatar working={!!mode}>{children}</BreathingAvatar>
      {mode === 'typing' && <TypingBadge left={badgeLeft} />}
    </View>
  )
}
