/** How hard a bot thinks, as on the PC (app/src/components/ModelPicker.tsx): the level in big letters, the model, back to Auto,
 *  and a slider. In a chat's model panel and on the Model page. The knob stays under the finger on the screen's own thread, ticks at each stop
 *  and settles on the nearest one; saving happens behind it (Owner, 1 Jan 2027). */
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'
import { GestureDetector, useExclusiveGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import type { Bot, ModelRef, ModelTier, ThinkingLevel } from '@shared/types'
import { THINKING_LEVELS, stopOf, stopsFor, thinkingLevel } from '@shared/lib/thinking'
import { prettyModel } from '@shared/lib/models'
import { haptic } from '../lib/haptics'
import { softSpring } from '../lib/soft'
import { useGroove } from '../lib/store'
import { themedStyles, useColors } from '../theme'
import { Icon } from './Icon'

const KNOB = 32
const EDGE = 4

export function ThinkingSlider({ bot, tier, model, bare, short, onLevel, onModel }: {
  bot: Bot; tier?: ModelTier; model: ModelRef; /** Without a card of its own, inside a panel. */ bare?: boolean; /** Two of them under each other: no explanation. */ short?: boolean
  onLevel: (level: ThinkingLevel) => void; onModel?: () => void
}) {
  const colors = useColors()
  const s = useStyles()
  const providers = useGroove((st) => st.models)
  const stops = stopsFor(providers, model)
  const last = stops.length - 1
  const level = thinkingLevel(bot, tier)
  const [width, setWidth] = useState(0)
  const [moving, setMoving] = useState<number | null>(null)
  const auto = moving === null && (level === 'auto' || stopOf(level, stops) < 0)
  const at = moving ?? (auto ? 2 : stopOf(level, stops))
  const info = auto ? THINKING_LEVELS.find((l) => l.id === level) : stops[at]
  const room = Math.max(1, width - KNOB - EDGE * 2)

  const x = useSharedValue(at / last)
  const held = useSharedValue(false)
  const near = useSharedValue(at)
  const size = useSharedValue(1)
  // Set from elsewhere (Auto, the PC, another model): the knob goes there, unless a finger has it.
  useEffect(() => { if (!held.value) { near.value = at; x.value = withSpring(at / last, softSpring(0, 320)) } }, [at, last, held, near, x])

  const cross = (stop: number) => { haptic('selection'); setMoving(stop) }
  const commit = (stop: number) => { setMoving(null); const next = stops[stop]; if (next && next.id !== level) onLevel(next.id) }
  const cancel = () => setMoving(null)
  const follow = (px: number) => {
    'worklet'
    const to = Math.max(0, Math.min(1, (px - EDGE - KNOB / 2) / room))
    const stop = Math.round(to * last)
    if (stop !== near.value) { near.value = stop; scheduleOnRN(cross, stop) }
    return to
  }
  const pan = usePanGesture({
    activeOffsetX: [-4, 4], failOffsetY: [-14, 14],
    onActivate: () => { 'worklet'; held.value = true; size.value = withSpring(1.08, softSpring(0, 200)) },
    onUpdate: (e) => { 'worklet'; x.value = follow(e.x) },
    onFinalize: (e) => {
      'worklet'
      if (!held.value) return
      held.value = false
      size.value = withSpring(1, softSpring(0, 200))
      x.value = withSpring(near.value / last, softSpring(0, 280))
      if (e.canceled) scheduleOnRN(cancel)
      else scheduleOnRN(commit, near.value)
    },
  })
  const tap = useTapGesture({
    onDeactivate: (e) => { 'worklet'; if (e.canceled) return; follow(e.x); x.value = withSpring(near.value / last, softSpring(0, 280)); scheduleOnRN(commit, near.value) },
  })
  const gesture = useExclusiveGestures(pan, tap)
  const step = (by: number) => { const next = Math.max(0, Math.min(last, at + by)); haptic('selection'); commit(next) }
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: EDGE + x.value * room }, { scale: size.value }] }))
  const fill = useAnimatedStyle(() => ({ transform: [{ translateX: (x.value - 1) * room }] }))

  return (
    <View style={bare ? s.bare : s.card}>
      <View style={s.head}>
        <View style={{ flex: 1 }}>
          <Text style={s.level}>{info?.label ?? 'Model default'}</Text>
          <Pressable disabled={!onModel} onPress={() => { haptic('selection'); onModel?.() }} hitSlop={8} style={s.modelRow} accessibilityRole={onModel ? 'button' : undefined} accessibilityLabel={`Model: ${prettyModel(model.model)}`}>
            <Text style={s.model} numberOfLines={1}>{tier ? `${tier === 'fast' ? 'Fast' : 'Deep'} · ` : ''}{prettyModel(model.model)}</Text>
            {onModel ? <Icon name="chevron.right" size={12} color={colors.text3} /> : null}
          </Pressable>
        </View>
        <Pressable style={[s.round, level === 'auto' && { opacity: 0.35 }]} hitSlop={4} disabled={level === 'auto'} accessibilityRole="button" accessibilityLabel="Back to automatic thinking"
          onPress={() => { haptic('selection'); onLevel('auto') }}><Icon name="arrow.counterclockwise" size={16} color={colors.text2} /></Pressable>
      </View>
      <GestureDetector gesture={gesture}>
        <View style={s.track} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} accessible accessibilityRole="adjustable" accessibilityLabel="Thinking" accessibilityValue={{ text: info?.label ?? 'Model default' }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]} onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}>
          {width > 0 && <>
            <Animated.View style={[s.fill, { opacity: auto ? 0.25 : 1 }, fill]} />
            {stops.map((l, i) => <View key={l.id} style={[s.dot, { left: EDGE + KNOB / 2 - 2.5 + (room * i) / last }, i <= at && { backgroundColor: 'rgba(255,255,255,0.55)' }]} />)}
            <Animated.View style={[s.knob, auto && { backgroundColor: colors.text3 }, knob]} />
          </>}
        </View>
      </GestureDetector>
      <View style={s.ends}><Text style={s.small}>Faster</Text><Text style={s.small}>Smarter</Text></View>
      {!short && <Text style={s.hint}>{info?.hint ?? "The model's own default. Move the slider to set a level."}</Text>}
    </View>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  card: { backgroundColor: colors.group, borderRadius: 22, padding: 16, gap: 12 },
  bare: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 10, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  level: { color: colors.text, fontSize: 24, fontWeight: '700' },
  modelRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  model: { color: colors.text3, fontSize: 15, flexShrink: 1 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.scheme === 'dark' ? '#2c2c2e' : '#e9e9ec' },
  track: { height: KNOB + EDGE * 2, borderRadius: (KNOB + EDGE * 2) / 2, overflow: 'hidden', justifyContent: 'center', backgroundColor: colors.scheme === 'dark' ? '#2c2c2e' : '#e2e2e6' },
  fill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: (KNOB + EDGE * 2) / 2, backgroundColor: '#0a84ff' },
  dot: { position: 'absolute', width: 5, height: 5, borderRadius: 2.5, backgroundColor: colors.text4 },
  knob: { position: 'absolute', left: 0, width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: '#fff' },
  ends: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -4 },
  small: { color: colors.text3, fontSize: 13 },
  hint: { color: colors.text4, fontSize: 13, lineHeight: 18 },
}))
