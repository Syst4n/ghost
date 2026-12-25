/**
 * Sauron, the router's face on the iPhone (KHA-124). The helm is the same drawing as on the Mac
 * (app/src/lib/sauronSvg.ts), drawn natively. Its life is added with Reanimated, as the bots' is: it pops in,
 * breathes, its eyes flicker and blink, it looks around now and then, and on the home screen a fire glow and
 * rising sparks sit behind it. `glance` turns it toward the bot it hands work to (the hand-off line).
 */
import { memo, useEffect, useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import Svg, { Defs, RadialGradient, Rect, SvgXml, Stop } from 'react-native-svg'
import Animated, {
  cancelAnimation, Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming,
} from 'react-native-reanimated'
import { SAURON_BODY } from '@shared/lib/sauronSvg'
import { useAwake } from '../lib/awake'

/** The drawing's box (viewBox "0 -62 100 175"): width 100, height 175, top at -62. */
const VIEW_W = 100
const VIEW_H = 175
const VIEW_TOP = -62
/** Where the eyes sit in the drawing. */
const EYES = [{ x: 36, y: 58.4 }, { x: 64, y: 58.4 }]
const SPARKS = [
  { x: 0.3, delay: 0, size: 3 }, { x: 0.7, delay: 700, size: 2.4 }, { x: 0.44, delay: 1400, size: 2 },
  { x: 0.58, delay: 2100, size: 3.2 }, { x: 0.2, delay: 2800, size: 2 }, { x: 0.82, delay: 1100, size: 2.6 },
]
const RM = ReduceMotion.System
/** How quickly the face comes to rest when its page is covered. */
const REST = { duration: 200, reduceMotion: RM }

/** The Mac's markup for react-native-svg: no CSS filters or classes (not drawn natively), no embers (animated here),
 *  and ids made unique per size so two faces never share a gradient. */
function nativeMarkup(suffix: string): string {
  const body = SAURON_BODY
    .replace(/<filter[\s\S]*?<\/filter>/g, '')
    .replace(/\sfilter="url\(#[^)]*\)"/g, '')
    .replace(/<circle class="ember"[^>]*\/>/g, '')
    .replace(/\sclass="[^"]*"/g, '')
    .replace(/s2([A-Z][A-Za-z]*)/g, `s2$1${suffix}`)
  return `<svg viewBox="0 ${VIEW_TOP} ${VIEW_W} ${VIEW_H}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`
}

const markupCache = new Map<string, string>()
function markupFor(suffix: string): string {
  let m = markupCache.get(suffix)
  if (!m) { m = nativeMarkup(suffix); markupCache.set(suffix, m) }
  return m
}

/** One rising spark behind the big face. */
function Spark({ left, top, size, delay, awake }: { left: number; top: number; size: number; delay: number; awake: boolean }) {
  const t = useSharedValue(0)
  useEffect(() => {
    if (!awake) { t.value = 0; return }
    t.value = withDelay(delay, withRepeat(withTiming(1, { duration: 3200, easing: Easing.out(Easing.quad), reduceMotion: RM }), -1, false))
    return () => cancelAnimation(t)
  }, [t, delay, awake])
  const style = useAnimatedStyle(() => ({
    opacity: t.value < 0.15 ? t.value / 0.15 : 1 - (t.value - 0.15) / 0.85,
    transform: [{ translateY: -t.value * 120 }, { translateX: Math.sin(t.value * 6) * 6 }],
  }))
  return <Animated.View pointerEvents="none" style={[styles.spark, { left, top, width: size, height: size, borderRadius: size / 2 }, style]} />
}

export const Sauron = memo(function Sauron({ size = 40, big = false, glow = false, glance = false, label = 'Sauron' }: {
  /** Width in points; the helm is 1.75 times as tall. */
  size?: number
  /** The home screen face: sparks and a slower, larger breath. */
  big?: boolean
  /** The fire glow behind it. */
  glow?: boolean
  /** Turned toward the right, where the bot it handed work to sits. */
  glance?: boolean
  label?: string
}) {
  const width = size
  const height = Math.round(size * 1.75)
  const xml = useMemo(() => markupFor(String(Math.round(size))), [size])
  const pop = useSharedValue(0)
  const breath = useSharedValue(0)
  const flicker = useSharedValue(1)
  const lid = useSharedValue(1)
  const look = useSharedValue(0)
  const heat = useSharedValue(0)

  // At rest while nobody can see it: a chat, another page or Take over is on top.
  const awake = useAwake()
  useEffect(() => { pop.value = withSpring(1, { damping: 11, stiffness: 160, reduceMotion: RM }) }, [pop])
  useEffect(() => {
    if (!awake) {
      breath.value = withTiming(0, REST)
      heat.value = withTiming(0, REST)
      flicker.value = withTiming(1, REST)
      lid.value = withTiming(1, REST)
      return
    }
    breath.value = withRepeat(withTiming(1, { duration: big ? 2600 : 2200, easing: Easing.inOut(Easing.sin), reduceMotion: RM }), -1, true)
    flicker.value = withRepeat(withSequence(
      withTiming(0.72, { duration: 140, reduceMotion: RM }), withTiming(1, { duration: 220, reduceMotion: RM }),
      withTiming(0.86, { duration: 120, reduceMotion: RM }), withTiming(1, { duration: 900, reduceMotion: RM }),
    ), -1, false)
    // A blink every few seconds, sometimes a double one.
    lid.value = withRepeat(withSequence(
      withDelay(3400, withTiming(0.08, { duration: 70, reduceMotion: RM })), withTiming(1, { duration: 110, reduceMotion: RM }),
      withDelay(2600, withTiming(0.08, { duration: 70, reduceMotion: RM })), withTiming(1, { duration: 100, reduceMotion: RM }),
      withDelay(140, withTiming(0.08, { duration: 60, reduceMotion: RM })), withTiming(1, { duration: 100, reduceMotion: RM }),
    ), -1, false)
    heat.value = withRepeat(withTiming(1, { duration: 1800, easing: Easing.inOut(Easing.sin), reduceMotion: RM }), -1, true)
    return () => { [breath, flicker, lid, heat].forEach(cancelAnimation) }
  }, [awake, big, breath, flicker, lid, heat])

  useEffect(() => {
    if (glance) {
      look.value = withSpring(1, { damping: 12, stiffness: 120, reduceMotion: RM })
      return
    }
    if (!awake) { look.value = withTiming(0, REST); return }
    // The router watches the whole screen: now and then it looks left, right, and back.
    look.value = withRepeat(withSequence(
      withDelay(2200, withTiming(-0.8, { duration: 520, easing: Easing.inOut(Easing.cubic), reduceMotion: RM })),
      withDelay(900, withTiming(0.8, { duration: 700, easing: Easing.inOut(Easing.cubic), reduceMotion: RM })),
      withDelay(700, withTiming(0, { duration: 520, easing: Easing.inOut(Easing.cubic), reduceMotion: RM })),
    ), -1, false)
    return () => cancelAnimation(look)
  }, [awake, glance, look])

  const head = useAnimatedStyle(() => ({
    transform: [
      { translateY: -breath.value * height * (big ? 0.018 : 0.012) },
      { translateX: look.value * width * 0.035 },
      { rotate: `${look.value * 3}deg` },
      { scale: (0.6 + 0.4 * pop.value) * (1 + breath.value * 0.012) },
    ],
    opacity: Math.min(1, pop.value * 1.4),
  }))
  const eyes = useAnimatedStyle(() => ({
    opacity: flicker.value * lid.value,
    transform: [{ translateX: look.value * width * 0.025 }, { scaleY: lid.value }],
  }))
  const aura = useAnimatedStyle(() => ({ opacity: 0.55 + heat.value * 0.35, transform: [{ scale: 0.94 + heat.value * 0.1 }] }))

  // The drawn slits are 15 by 5.4 units; the glow over them is a little thinner, so the helm's shape shows.
  const eyeW = width * 0.14
  const eyeH = Math.max(1.5, (height * 4.2) / VIEW_H)
  const face = (
    <Animated.View style={[{ width, height }, head]} accessible accessibilityRole="image" accessibilityLabel={label}>
      <SvgXml xml={xml} width={width} height={height} />
      {/* The glowing eye slits, over the drawn ones, so they can flicker and blink. */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, eyes]}>
        {EYES.map((e, i) => (
          <View key={i} style={{
            position: 'absolute', width: eyeW, height: eyeH, borderRadius: eyeH / 2,
            left: (e.x / VIEW_W) * width - eyeW / 2, top: ((e.y - VIEW_TOP) / VIEW_H) * height - eyeH / 2,
            backgroundColor: '#ffe3a1', opacity: 0.9, transform: [{ rotate: `${i === 0 ? 14 : -14}deg` }],
            shadowColor: '#ff7a1a', shadowOpacity: 1, shadowRadius: Math.max(2, width * 0.06), shadowOffset: { width: 0, height: 0 },
          }} />
        ))}
      </Animated.View>
    </Animated.View>
  )
  if (!glow) return face
  const sky = width * 3.2
  return (
    <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', width: sky, height: sky, left: (width - sky) / 2, top: height * 0.62 - sky / 2 }, aura]}>
        <Svg width={sky} height={sky}>
          <Defs>
            <RadialGradient id="sauronAura" cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor="#ff6a1a" stopOpacity={0.55} />
              <Stop offset="0.55" stopColor="#ff3d00" stopOpacity={0.14} />
              <Stop offset="1" stopColor="#ff3d00" stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x={0} y={0} width={sky} height={sky} fill="url(#sauronAura)" />
        </Svg>
      </Animated.View>
      {big && SPARKS.map((p, i) => <Spark key={i} left={p.x * width} top={height * 0.92} size={p.size} delay={p.delay} awake={awake} />)}
      {face}
    </View>
  )
})

const styles = StyleSheet.create({
  spark: { position: 'absolute', backgroundColor: '#ffc46b', shadowColor: '#ff8a2a', shadowOpacity: 1, shadowRadius: 3, shadowOffset: { width: 0, height: 0 } },
})
