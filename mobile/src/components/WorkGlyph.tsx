/**
 * The animated working states on the iPhone (KHA-120): the bot itself acts out what it is doing, the same moves as
 * the Mac (app/src/styles/work.css). Owner picked them on 18 Dec 2026: the alive bot (eyes and body move), an
 * orbiting light while it browses, a hop toward a teammate, a "?" when it asks you, an hourglass while it waits,
 * a nod with rising dots while it writes, a droop and a red "!" when it is stuck, a happy hop when it is done and
 * a wake-up hello when its chat opens. The bot's own acting keeps playing with Reduce Motion on (owner's call,
 * 18 Dec 2026: with it frozen the bots looked dead on the iPhone); fades and springs around it still follow it.
 */
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, { Easing, Extrapolation, FadeIn, ZoomIn, interpolate, ReduceMotion, useAnimatedStyle, useSharedValue, withRepeat, withSpring, withTiming, type SharedValue } from 'react-native-reanimated'
import Svg, { G, Path, Rect } from 'react-native-svg'
import { Image } from 'expo-image'
import { PATHS, TILT, eyeColor, isPale } from '@shared/lib/avatarShapes'
import { AFTERGLOW_MS, MODE_WORD, afterglow, type WorkMode } from '@shared/lib/workMode'
import type { Bot } from '@shared/types'
import { hub } from '../lib/hub'
import { ringFor, ringPath } from '../lib/ring'
import { font, useColors, themedStyles } from '../theme'

const RM = ReduceMotion.System
/** The acting loops play even with Reduce Motion on: they are small, slow moves in one small spot. */
const ACT = ReduceMotion.Never
const TAU = Math.PI * 2
/** One round of the thinking dots. */
const DOTS_MS = 1200
/** One round of each state's motion, in ms (the Mac's keyframe lengths). */
const ROUND: Record<WorkMode, number> = { thinking: 3600, browsing: 2200, asking: 1800, question: 2400, waiting: 3000, typing: 1800, working: 3400, stuck: 3200, done: 1300, hello: 2600 }

/** A clock going 0 → 1 over and over, `ms` per round; still at 0 when `ms` is 0. */
function useClock(ms: number): SharedValue<number> {
  const t = useSharedValue(0)
  useEffect(() => {
    t.value = 0
    if (ms) t.value = withRepeat(withTiming(1, { duration: ms, easing: Easing.linear }), -1, false, undefined, ACT)
  }, [t, ms])
  return t
}

function kf(t: number, at: number[], v: number[]) {
  'worklet'
  return interpolate(t, at, v, Extrapolation.CLAMP)
}

/** The body's move for a state at time t (0..1): [rotate deg, x, y, scale] in viewBox units. */
function bodyAt(mode: WorkMode | null, t: number): [number, number, number, number] {
  'worklet'
  switch (mode) {
    case 'thinking': return [-5 * Math.cos(TAU * t), 0, 0, 1]
    case 'asking': return [kf(t, [0, 0.2, 0.4, 1], [0, 6, 2, 0]), kf(t, [0, 0.2, 0.4, 1], [0, 5, 3, 0]), kf(t, [0, 0.2, 0.4, 1], [0, -9, 0, 0]), 1]
    case 'question': return [kf(t, [0, 0.15, 0.8, 1], [0, -7, -7, 0]), 0, kf(t, [0, 0.15, 0.35, 0.8, 1], [0, -6, -2, -2, 0]), 1]
    case 'waiting': return [kf(t, [0, 0.8, 0.88, 1], [3, 3, -2, 3]), 0, kf(t, [0, 0.8, 0.88, 1], [0, 0, -3, 0]), 1]
    case 'stuck': return [kf(t, [0, 0.55, 0.62, 0.68, 0.74, 0.8, 1], [-5, -5, -1, -8, -3, -5, -5]), 0, 4, 1]
    case 'done': return [0, 0, kf(t, [0, 0.18, 0.42, 0.66, 0.82, 1], [0, 3, -12, 0, 0, 0]), kf(t, [0, 0.18, 0.42, 0.66, 1], [1, 0.95, 1.02, 1, 1])]
    case 'hello': return [0, 0, kf(t, [0, 0.25, 0.55, 1], [4, -6, 0, 0]), kf(t, [0, 0.25, 0.55, 1], [0.9, 1.06, 1, 1])]
    case 'typing': return [1 - Math.cos(2 * TAU * t), 0, 1.5 * (1 - Math.cos(2 * TAU * t)), 1]
    default: return [0, 0, 0, 1]
  }
}

/** Where the eyes look: [x, y] in viewBox units. */
function eyesAt(mode: WorkMode | null, t: number): [number, number] {
  'worklet'
  switch (mode) {
    case 'thinking': return [kf(t, [0, 0.38, 0.5, 0.88, 1], [-5, -5, 5, 5, -5]), -6.5]
    case 'browsing': case 'working': return [7 * Math.sin(TAU * t), -6 * Math.cos(TAU * t)]
    case 'asking': return [8, 0]
    case 'question': return [0, -3]
    case 'waiting': return [8, kf(t, [0, 0.75, 0.86, 1], [-2, 5, -5, -2])]
    case 'stuck': return [-3, 7]
    case 'hello': return [kf(t, [0, 0.4, 0.55, 0.75, 1], [0, 0, -4, -4, 0]), 0]
    case 'typing': return [0, 6]
    default: return [0, 0]
  }
}

/** The eyes' height: blinks now and then; wide open with a double blink while it asks you. */
function lidsAt(mode: WorkMode | null, t: number, blink: number): number {
  'worklet'
  if (mode === 'question') return kf(t, [0, 0.1, 0.2, 0.78, 0.84, 0.88, 0.92, 0.96, 1], [1, 1, 1.18, 1.18, 0.1, 1.18, 0.1, 1, 1])
  if (mode === 'stuck') return 0.62 - 0.08 * Math.sin(TAU * t)
  if (mode === 'done') return 0.35
  if (mode === 'hello') return kf(t, [0, 0.08, 0.27, 0.5, 1], [0.1, 0.1, 1.15, 1, 1])
  if (!mode) return 1
  return kf(blink, [0, 0.44, 0.47, 0.5, 1], [1, 1, 0.1, 1, 1])
}

type AvatarBot = Pick<Bot, 'color' | 'shape' | 'avatar'>

/** A bot's avatar that acts out its working state; a still avatar when `mode` is null. */
export const AnimatedAvatar = memo(function AnimatedAvatar({ bot, size, mode, dots = true, tight = false }: {
  bot: AvatarBot; size: number; mode: WorkMode | null
  /** false where a name sits right under the bot: the dots would sit on it, and the nod says it alone. */
  dots?: boolean
  /** The chat's header: a name sits just under the bot and the status bar just above, so the orbit stays on the
   *  bot's edge and everything else stays beside it rather than over its head. */
  tight?: boolean
}) {
  const colors = useColors()
  const t = useClock(mode ? ROUND[mode] : 0)
  const blink = useClock(mode ? 3600 : 0)
  const u = size / 100
  const body = useAnimatedStyle(() => {
    const [r, x, y, sc] = bodyAt(mode, t.value)
    return { transform: [{ translateY: size * 0.28 }, { translateX: x * u }, { translateY: y * u }, { rotate: `${r}deg` }, { scale: sc }, { translateY: -size * 0.28 }] }
  })
  const eyes = useAnimatedStyle(() => {
    const [x, y] = eyesAt(mode, t.value)
    return { transform: [{ translateX: x * u }, { translateY: y * u }, { scaleY: lidsAt(mode, t.value, blink.value) }] }
  })
  const tilt = TILT[bot.shape] ?? 0
  const swap = colors.scheme === 'light' && isPale(bot.color)
  const fill = swap ? '#161616' : bot.color
  const eye = swap ? '#f5f5f5' : eyeColor(bot.color)
  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={[{ width: size, height: size }, body]}>
        {bot.avatar ? (
          <Image source={{ uri: hub.media(bot.avatar) }} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" cachePolicy="memory-disk" />
        ) : (
          <>
            <Svg width={size} height={size} viewBox="0 0 100 100">
              <G rotation={tilt} origin="50, 50"><Path d={PATHS[bot.shape] ?? PATHS.pebble!} fill={fill} /></G>
            </Svg>
            {/* The eyes sit in a layer of their own so they can look around and blink. */}
            <Animated.View style={[StyleSheet.absoluteFill, eyes]}>
              <Svg width={size} height={size} viewBox="0 0 100 100">
                <G rotation={tilt} origin="50, 50" fill={eye}>
                  <Rect x={33} y={41} width={11} height={23} rx={5} rotation={-9} origin="39, 52" />
                  <Rect x={54} y={41} width={11} height={23} rx={5} rotation={-9} origin="60, 52" />
                </G>
              </Svg>
            </Animated.View>
          </>
        )}
      </Animated.View>
      {mode && <Effects key={mode} bot={bot} mode={mode} size={size} t={t} dots={dots} tight={tight} />}
    </View>
  )
})

/** One small round thing that fades and moves with the clock (bubbles, the spark). */
function Bit({ t, size, style, at, opacity, x, y, scale }: {
  t: SharedValue<number>; size: number; style: object; at: number[]; opacity: number[]; x?: number[]; y?: number[]; scale?: number[]
}) {
  const s = size / 96
  const anim = useAnimatedStyle(() => ({
    opacity: kf(t.value, at, opacity),
    transform: [{ translateX: x ? kf(t.value, at, x) * s : 0 }, { translateY: y ? kf(t.value, at, y) * s : 0 }, { scale: scale ? kf(t.value, at, scale) : 1 }],
  }))
  return <Animated.View style={[style, anim]} />
}

/** Room around the avatar's 0..100 box for the ring. */
const RING_ROOM = 24

/** Browsing: a light running along a ring that follows the bot's own shape (KHA-155; lib/ring). */
function Orbit({ bot, size, t, tight, line }: { bot: AvatarBot; size: number; t: SharedValue<number>; tight: boolean; line: boolean }) {
  const colors = useColors()
  const s = size / 96
  const u = size / 100
  const d = 10 * s + 2
  const ring = useMemo(() => {
    const at = ringFor(bot.avatar ? null : PATHS[bot.shape] ?? PATHS.pebble!, TILT[bot.shape] ?? 0, tight ? 6 : 13)
    const loop = [...at, at[0]!]
    return { path: ringPath(at), steps: loop.map((_, i) => i / at.length), xs: loop.map((p) => p[0] * u), ys: loop.map((p) => p[1] * u) }
  }, [bot.avatar, bot.shape, tight, u])
  const light = useAnimatedStyle(() => ({ transform: [{ translateX: kf(t.value, ring.steps, ring.xs) - d / 2 }, { translateY: kf(t.value, ring.steps, ring.ys) - d / 2 }] }))
  const box = 100 + 2 * RING_ROOM
  return (
    <>
      {line && (
        <Svg width={box * u} height={box * u} viewBox={`${-RING_ROOM} ${-RING_ROOM} ${box} ${box}`} style={{ position: 'absolute', left: -RING_ROOM * u, top: -RING_ROOM * u }}>
          <Path d={ring.path} fill="none" stroke={colors.lineStrong} strokeWidth={(1.5 * s + 0.5) / u} strokeLinejoin="round" />
        </Svg>
      )}
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: d, height: d, borderRadius: d / 2, backgroundColor: colors.text, shadowColor: colors.text, shadowOpacity: 0.9, shadowRadius: 6 * s, shadowOffset: { width: 0, height: 0 } }, light]} />
    </>
  )
}

/** What appears around the bot in each state. Sizes are for a 96 pt avatar and scale with it. */
function Effects({ bot, mode, size, t, dots, tight }: { bot: AvatarBot; mode: WorkMode; size: number; t: SharedValue<number>; dots: boolean; tight: boolean }) {
  const colors = useColors()
  const s = size / 96
  const dot = (d: number) => ({ position: 'absolute' as const, width: d * s + 1, height: d * s + 1, borderRadius: d, backgroundColor: colors.text2 })
  const mate = useAnimatedStyle(() => ({ transform: [{ translateY: kf((t.value + 0.5) % 1, [0, 0.2, 0.4, 1], [0, -7, 0, 0]) * s }] }))
  const bob = useAnimatedStyle(() => ({ transform: [{ translateY: (-1.5 - 1.5 * s) * (1 - Math.cos(TAU * t.value)) }, { rotate: `${-3 * (1 - Math.cos(TAU * t.value))}deg` }] }))
  let fx: ReactNode = null
  if (mode === 'thinking') {
    fx = <>
      <Bit t={t} size={size} style={[dot(9), { right: -4 * s, top: tight ? 30 * s : -2 * s }]} at={[0, 0.25, 0.6, 1]} opacity={[0, 0.85, 0, 0]} y={[6, 0, -8, -8]} scale={[0.5, 1, 1.1, 1.1]} />
      <Bit t={t} size={size} style={[dot(12), { right: -16 * s, top: tight ? 14 * s : -18 * s }]} at={[0, 0.125, 0.375, 0.725, 1]} opacity={[0, 0, 0.85, 0, 0]} y={[6, 6, 0, -8, -8]} scale={[0.5, 0.5, 1, 1.1, 1.1]} />
    </>
  } else if (mode === 'browsing' || mode === 'working') {
    fx = <Orbit bot={bot} size={size} t={t} tight={tight} line={mode === 'browsing'} />
  } else if (mode === 'asking') {
    fx = <>
      <Bit t={t} size={size} style={{ position: 'absolute', right: -6 * s, top: '44%', width: 6 * s + 1, height: 6 * s + 1, borderRadius: 6, backgroundColor: '#c9b8ff' }} at={[0, 0.15, 0.45, 0.55, 1]} opacity={[0, 1, 1, 0, 0]} x={[0, 2, 10, 10, 10]} />
      <Animated.View style={[{ position: 'absolute', right: -30 * s, bottom: 4 * s, width: 34 * s, height: 34 * s, borderRadius: 34, backgroundColor: '#8b6cf0', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 * s }, mate]}>
        <View style={{ width: 4 * s, height: 9 * s, borderRadius: 4, backgroundColor: '#1a1030' }} />
        <View style={{ width: 4 * s, height: 9 * s, borderRadius: 4, backgroundColor: '#1a1030' }} />
      </Animated.View>
    </>
  } else if (mode === 'question') {
    const d = 30 * s + 4
    fx = (
      <Animated.View style={[{ position: 'absolute', right: -14 * s, top: tight ? 14 * s : -14 * s, width: d, height: d, borderRadius: d / 2, borderBottomLeftRadius: d * 0.18, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' }, bob]}>
        <Text style={{ color: colors.bg, fontSize: 18 * s + 3, fontWeight: '700', lineHeight: 18 * s + 6 }}>?</Text>
      </Animated.View>
    )
  } else if (mode === 'waiting') {
    fx = <Hourglass t={t} size={size} />
  } else if (mode === 'stuck') {
    const d = 26 * s + 4
    fx = (
      <Animated.View entering={ZoomIn.springify().reduceMotion(RM)} style={{ position: 'absolute', right: -12 * s, top: tight ? 6 * s : -10 * s, width: d, height: d, borderRadius: d / 2, backgroundColor: '#e0745f', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: '#1a0f0c', fontSize: 16 * s + 3, fontWeight: '800', lineHeight: 16 * s + 6 }}>!</Text>
      </Animated.View>
    )
  } else if (mode === 'done') {
    const rays: [number, number][] = [[-58, -40], [58, -40], [-66, 10], [66, 10], [0, tight ? -40 : -66]]
    fx = <>{rays.map(([x, y], i) => (
      <Bit key={i} t={t} size={size} style={[dot(7), { left: '50%', top: '50%', marginLeft: -3.5 * s, marginTop: -3.5 * s }]}
        at={[0, 0.25, 0.35, 0.75, 1]} opacity={[0, 0, 1, 0, 0]} x={[0, 0, x * 0.25, x, x]} y={[0, 0, y * 0.25, y, y]} scale={[1, 1, 1, 0.4, 0.4]} />
    ))}</>
  } else if (dots && mode === 'typing') {
    fx = (
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: -16 * s - 3, flexDirection: 'row', justifyContent: 'center', gap: 5 * s + 1 }}>
        {[0, 1, 2].map((i) => <Rise key={i} t={t} size={size} phase={i * 0.083} />)}
      </View>
    )
  }
  return <Animated.View entering={FadeIn.duration(260).reduceMotion(RM)} style={StyleSheet.absoluteFill} pointerEvents="none">{fx}</Animated.View>
}

/** Waiting: an hourglass beside the bot; its sand runs down, then it flips with a little spring. */
function Hourglass({ t, size }: { t: SharedValue<number>; size: number }) {
  const colors = useColors()
  const s = size / 96
  const w = 16 * s + 2
  const h = 13 * s + 1.5
  const flip = useAnimatedStyle(() => ({ transform: [{ rotate: `${kf(t.value, [0, 0.8, 0.9, 0.95, 1], [0, 0, 195, 180, 180])}deg` }] }))
  const top = useAnimatedStyle(() => ({ opacity: kf(t.value, [0, 0.8, 1], [1, 0.3, 0.3]) }))
  const bottom = useAnimatedStyle(() => ({ opacity: kf(t.value, [0, 0.8, 1], [0.3, 1, 1]) }))
  const tri = (up: boolean) => ({
    width: 0, height: 0, borderLeftWidth: w / 2, borderRightWidth: w / 2, borderLeftColor: 'transparent', borderRightColor: 'transparent',
    ...(up ? { borderBottomWidth: h, borderBottomColor: colors.text } : { borderTopWidth: h, borderTopColor: colors.text }),
  })
  return (
    <Animated.View style={[{ position: 'absolute', right: -22 * s - 2, top: '50%', marginTop: -h, width: w, height: h * 2 }, flip]}>
      <Animated.View style={[tri(false), top]} />
      <Animated.View style={[tri(true), bottom]} />
    </Animated.View>
  )
}

function Rise({ t, size, phase }: { t: SharedValue<number>; size: number; phase: number }) {
  const colors = useColors()
  const s = size / 96
  // About the Mac's 1.1 s per rise, each dot a little after the one before.
  const anim = useAnimatedStyle(() => {
    const p = ((t.value * 1.64) + 1 - phase) % 1
    return { opacity: kf(p, [0, 0.3, 0.6, 1], [0.35, 1, 0.35, 0.35]), transform: [{ translateY: kf(p, [0, 0.3, 0.6, 1], [0, -4 * s - 1, 0, 0]) }] }
  })
  return <Animated.View style={[{ width: 7 * s + 1, height: 7 * s + 1, borderRadius: 8, backgroundColor: colors.text2 }, anim]} />
}

/**
 * The mode to show: workMode's, plus a moment of done when a turn ends, and of hello when `hello` is set as the
 * avatar first appears (the chat's title, so it says hello each time a chat opens).
 */
export function useShownMode(now: WorkMode | null, hello = false): WorkMode | null {
  const prev = useRef<WorkMode | null>(now)
  const [glow, setGlow] = useState<WorkMode | null>(() => (afterglow(null, now, hello) === 'hello' ? 'hello' : null))
  useEffect(() => {
    const next = afterglow(prev.current, now, false)
    prev.current = now
    if (now) setGlow(null)
    else if (next === 'done') setGlow('done')
  }, [now])
  useEffect(() => {
    if (!glow) return
    const timer = setTimeout(() => setGlow(null), AFTERGLOW_MS)
    return () => clearTimeout(timer)
  }, [glow])
  return now ?? glow
}

/** Grows a little with a soft spring while `up` is set: the bot at the top of the chat when Owner sends. */
export function GrowOnWork({ up, fromBottom = false, children }: { up: boolean; fromBottom?: boolean; children: ReactNode }) {
  const v = useSharedValue(0)
  useEffect(() => { v.value = withSpring(up ? 1 : 0, { damping: 13, stiffness: 170, mass: 0.8, reduceMotion: RM }) }, [up, v])
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 1 + 0.12 * v.value }] }))
  // fromBottom: grows up and out, never down onto a name under it.
  return <Animated.View style={[fromBottom ? { transformOrigin: 'bottom' } : null, style]}>{children}</Animated.View>
}

/** A line that is happening now: it dims and brightens slowly (still when Reduce Motion is on). */
export function Breathing({ style, children }: { style: object; children: string }) {
  const v = useSharedValue(1)
  useEffect(() => { v.value = withRepeat(withTiming(0.5, { duration: 950, easing: Easing.inOut(Easing.quad) }), -1, true, undefined, RM) }, [v])
  const breathe = useAnimatedStyle(() => ({ opacity: v.value }))
  return <Animated.Text style={[style, breathe]} numberOfLines={1}>{children}</Animated.Text>
}

/** Three dots rising one after the other in a small answer bubble, where the answer will come (KHA-157). */
function ThinkingBubble({ label }: { label: string }) {
  const s = useStyles()
  const t = useSharedValue(0)
  useEffect(() => { t.value = withRepeat(withTiming(1, { duration: DOTS_MS, easing: Easing.linear }), -1, false, undefined, RM) }, [t])
  return (
    <Animated.View entering={FadeIn.duration(220).reduceMotion(RM)} style={s.thinking} accessibilityRole="text" accessibilityLabel={label}>
      {[0, 1, 2].map((i) => <ThinkingDot key={i} t={t} phase={i * 0.16} />)}
    </Animated.View>
  )
}

function ThinkingDot({ t, phase }: { t: SharedValue<number>; phase: number }) {
  const s = useStyles()
  const move = useAnimatedStyle(() => {
    const p = (t.value + 1 - phase) % 1
    return { opacity: kf(p, [0, 0.25, 0.5, 1], [0.4, 1, 0.4, 0.4]), transform: [{ translateY: kf(p, [0, 0.25, 0.5, 1], [0, -4, 0, 0]) }] }
  })
  return <Animated.View style={[s.thinkingDot, move]} />
}

/** The status row under a working bot's messages: dots while it thinks or starts to write, else one short word. */
export function WorkIndicator({ mode, note }: { mode: WorkMode; note?: string }) {
  const s = useStyles()
  const word = note || MODE_WORD[mode]
  if (!note && (mode === 'thinking' || mode === 'typing')) return <ThinkingBubble label={word} />
  return (
    <Animated.View key={word} entering={FadeIn.duration(220).reduceMotion(RM)} style={s.row} accessibilityRole="text" accessibilityLabel={word}>
      <Breathing style={s.word}>{word}</Breathing>
    </Animated.View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  row: { alignSelf: 'flex-start', paddingVertical: 2, paddingRight: 8 },
  thinking: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, height: 46, paddingHorizontal: 17, borderRadius: 20,
    backgroundColor: colors.bubbleTop, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.bubbleBorder,
  },
  thinkingDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.text2 },
  word: { color: colors.text3, fontFamily: font.text, fontSize: 16, lineHeight: 24 },
}))
