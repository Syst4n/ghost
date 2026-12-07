/**
 * The Canvas page, right of Home. For now it shows your bots as bubbles that float slowly around the screen;
 * tap one to open its chat. The workflow canvas (bots and the steps between them) will be built here later.
 *
 * Bubbles keep their place between visits (positions come from each bot's id, not from Math.random on every
 * draw), and they only move while the page is on screen, so the drift costs nothing while you are on Home.
 */
import { memo, useEffect, useMemo, useState } from 'react'
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native'
import Animated, { Easing, FadeIn, ReduceMotion, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import type { Bot } from '@shared/types'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { Avatar } from './Avatar'
import { PressScale } from './Motion'
import { Glass } from './Glass'
import { BAR_H } from './TabBar'
import { useColors, themedStyles } from '../theme'

/** A small seeded random generator, so a bot's bubble lands in the same spot every time. */
function seeded(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    h ^= h >>> 16
    return (h >>> 0) / 4294967296
  }
}

type Spot = { bot: Bot; x: number; y: number; size: number; drift: number; dx: number; dy: number; phase: number }

const LABEL = 22

/**
 * Scatter the bubbles over the whole area: one loose grid cell per bot, the cells shuffled and each bubble
 * placed somewhere inside its cell, so they look random but never pile up or leave half the screen empty.
 */
function scatter(bots: Bot[], w: number, h: number): Spot[] {
  if (!bots.length) return []
  const cols = bots.length <= 2 ? bots.length : bots.length <= 6 ? 2 : 3
  const rows = Math.ceil(bots.length / cols)
  const cw = w / cols
  const ch = h / rows
  const big = Math.min(cw - 34, ch - LABEL - 30, 104)
  const order = seeded(bots.map((b) => b.profile).join('|'))
  const cells = Array.from({ length: cols * rows }, (_, i) => i).sort(() => order() - 0.5)
  return bots.map((bot, i) => {
    const rnd = seeded(bot.profile)
    const size = Math.round(big * (0.78 + rnd() * 0.22))
    const cell = cells[i]!
    const cx = (cell % cols) * cw
    const cy = Math.floor(cell / cols) * ch
    const x = cx + 6 + rnd() * Math.max(0, cw - size - 36)
    const y = cy + 6 + rnd() * Math.max(0, ch - size - LABEL - 24)
    return { bot, x, y, size, drift: 9000 + rnd() * 7000, dx: 6 + rnd() * 10, dy: 8 + rnd() * 12, phase: rnd() * Math.PI * 2 }
  })
}

const Bubble = memo(function Bubble({ spot, moving }: { spot: Spot; moving: boolean }) {
  const s = useStyles()
  const unread = useGroove((st) => st.unread[spot.bot.profile])
  const busy = useGroove((st) => {
    const c = st.chats[spot.bot.profile]
    return c?.status === 'thinking' || c?.status === 'streaming' || c?.status === 'sending'
  })
  const t = useSharedValue(0)
  useEffect(() => {
    if (!moving) { cancelAnimation(t); return }
    // One loop of t is one full path; sin() makes 1 meet 0 again, so the repeat has no jump.
    t.value = withRepeat(withTiming(t.value + 1, { duration: spot.drift, easing: Easing.linear, reduceMotion: ReduceMotion.Never }), -1, false)
    return () => cancelAnimation(t)
  }, [moving, spot.drift, t])
  const float = useAnimatedStyle(() => {
    const a = t.value * Math.PI * 2 + spot.phase
    return { transform: [{ translateX: Math.sin(a) * spot.dx }, { translateY: Math.sin(a * 2 + 1) * spot.dy * 0.6 + Math.cos(a) * spot.dy * 0.4 }] }
  })
  return (
    <Animated.View style={[s.bubble, { left: spot.x, top: spot.y, width: spot.size + 24 }, float]}>
      <PressScale scaleTo={0.92} accessibilityRole="button" accessibilityLabel={`${spot.bot.name}${busy ? ', working' : unread ? ', unread' : ''}`}
        onPress={() => {
          haptic('selection')
          useGroove.getState().openChat(spot.bot.profile)
          router.push({ pathname: '/chat/[profile]', params: { profile: spot.bot.profile } })
        }} style={s.press}>
        <Glass style={[s.ring, { width: spot.size, height: spot.size, borderRadius: spot.size / 2 }, busy && s.ringBusy]}>
          <Avatar bot={spot.bot} size={Math.round(spot.size * 0.62)} />
        </Glass>
        {unread && <View style={s.dot} />}
        <Text style={s.name} numberOfLines={1}>{spot.bot.name}</Text>
      </PressScale>
    </Animated.View>
  )
})

export function CanvasPage({ active }: { active: boolean }) {
  const s = useStyles()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const still = useReducedMotion()
  const bots = useGroove((st) => st.bots)
  const [area, setArea] = useState<{ w: number; h: number } | null>(null)
  const visible = useMemo(() => bots.filter((b) => !b.hidden), [bots])
  const spots = useMemo(() => (area ? scatter(visible, area.w, area.h) : []), [visible, area])
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    if (!area || Math.abs(area.w - width) > 1 || Math.abs(area.h - height) > 1) setArea({ w: width, h: height })
  }
  return (
    <View style={s.screen}>
      <View style={[s.head, { paddingTop: insets.top + 14 }]}>
        <Text style={s.title}>Canvas</Text>
      </View>
      <View style={[s.field, { marginBottom: Math.max(insets.bottom, 12) + BAR_H + 18 }]} onLayout={onLayout}>
        {spots.map((spot) => (
          <Animated.View key={spot.bot.profile} entering={FadeIn.duration(260).reduceMotion(ReduceMotion.System)} style={StyleSheet.absoluteFill} pointerEvents="box-none">
            <Bubble spot={spot} moving={active && !still} />
          </Animated.View>
        ))}
        {area && !visible.length && <Text style={[s.empty, { color: colors.text3 }]}>Your bots will float here.</Text>}
      </View>
    </View>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  head: { alignItems: 'center', paddingBottom: 6 },
  title: { color: colors.text, fontSize: 17, fontWeight: '600' },
  field: { flex: 1, marginHorizontal: 4 },
  bubble: { position: 'absolute', alignItems: 'center' },
  press: { alignItems: 'center', gap: 6 },
  ring: { alignItems: 'center', justifyContent: 'center' },
  ringBusy: { borderWidth: 2, borderColor: colors.actionBlue },
  dot: { position: 'absolute', right: 8, top: 2, width: 12, height: 12, borderRadius: 6, backgroundColor: '#3B8CF5', borderWidth: 2, borderColor: colors.bg },
  name: { color: colors.text2, fontSize: 13, fontWeight: '500', maxWidth: '100%' },
  empty: { textAlign: 'center', marginTop: 80, fontSize: 15 },
}))
