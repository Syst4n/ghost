/**
 * The composer's model button and its panel (Owner, 1 Jan 2027: the slider of the PC "inside the chat"): how hard the bot thinks as a slider,
 * one model or a fast and a deep one (lightning and brain switch each of them on), the models used last, each signed-in source, and the full Model page. It rises from the bottom like the menu of a held message and goes
 * down with a finger. A native menu stood here before (8 Dec 2026); iOS menus can't hold a slider.
 */
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { ModelPolicy, ModelTier } from '@shared/types'
import { tiersOn, tierModel, toggleTier, withTiers } from '@shared/lib/modelTiers'
import { softSpring, softTiming } from '../lib/soft'
import { haptic } from '../lib/haptics'
import { useGroove } from '../lib/store'
import { freezeChat } from '../lib/chatFreeze'
import { font, size as sizes, useColors, themedStyles } from '../theme'
import { Glass } from './Glass'
import { Icon } from './Icon'
import { ThinkingSlider } from './ThinkingSlider'
import type { ModelChoice, ModelMenuProps } from './ModelMenu.types'

export function ModelMenu(props: ModelMenuProps) {
  const { tall, name, switching } = props
  const colors = useColors()
  const s = useStyles()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Pressable hitSlop={6} accessibilityRole="button" accessibilityLabel={`Model: ${name}`} onPress={() => { haptic('selection'); setOpen(true) }}
        style={({ pressed }) => [tall ? s.pill : s.round, pressed && s.pressedBtn]}>
        {switching ? <ActivityIndicator size="small" color={colors.composerIcon} /> : <Icon name="cpu" size={16} color={colors.composerIcon} />}
        {tall && <Text style={s.name} numberOfLines={1}>{name}</Text>}
      </Pressable>
      {open && <ModelSheet {...props} onClose={() => setOpen(false)} />}
    </>
  )
}

function ModelSheet({ bot, choices, onPick, onPolicy, onMore, onClose }: ModelMenuProps & { onClose: () => void }) {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const { height: screenH } = useWindowDimensions()
  const policy: ModelPolicy = bot.models?.mode ? bot.models : { mode: 'single' }
  const now = { provider: bot.model?.provider, model: bot.model?.model }
  const on = tiersOn(policy)
  const routed = on.length > 0
  // A list instead of the sliders: `tier` picks the model of the fast or the deep one, `source` is one signed-in source.
  const [list, setList] = useState<{ tier?: ModelTier; source?: string } | null>(null)
  const [up, setUp] = useState(true)
  const { recent, groups } = choices(list?.tier)
  const shown = list?.source ? groups.find((g) => g.title === list.source) : undefined

  const y = useSharedValue(screenH)
  useEffect(() => { y.value = withSpring(0, softSpring()); freezeChat(true); return () => freezeChat(false) }, [y])
  // A page is opened only once this panel is really gone: iOS drops a sheet that comes while another one leaves.
  const next = useRef<(() => void) | null>(null)
  const gone = () => { const go = next.current; next.current = null; onClose(); go?.() }
  const finish = () => { setUp(false); setTimeout(gone, Platform.OS === 'ios' ? 120 : 0) }
  const close = (then?: () => void) => { next.current = then ?? null; y.value = withTiming(screenH, softTiming(280), (done) => { if (done) scheduleOnRN(finish) }) }
  const pan = usePanGesture({
    activeOffsetY: [-10000, 12], failOffsetX: [-20, 20], enabled: !list?.source, // a source's list scrolls
    onUpdate: (e) => { 'worklet'; y.value = e.translationY > 0 ? e.translationY : e.translationY * 0.12 },
    onDeactivate: (e) => {
      'worklet'
      if (y.value > 110 || e.velocityY > 900) y.value = withTiming(screenH, softTiming(280), (done) => { if (done) scheduleOnRN(finish) })
      else y.value = withSpring(0, softSpring())
    },
  })
  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }))
  const dim = useAnimatedStyle(() => ({ opacity: interpolate(y.value, [0, 420], [1, 0], 'clamp') }))
  const failed = (what: string) => (e: unknown) => Alert.alert(`${what} not changed`, (e as Error).message)
  const { setThinking } = useGroove.getState()
  const change = (next: ModelPolicy) => { haptic('selection'); onPolicy(next) }

  const row = (c: ModelChoice, key: string) => (
    <Pressable key={key} style={({ pressed }) => [s.item, pressed && s.pressed]} accessibilityRole="menuitem" accessibilityState={{ selected: !!c.current }} accessibilityLabel={c.label}
      onPress={() => { haptic('selection'); setList(null); if (!c.current) onPick(c, list?.tier) }}>
      <View style={s.check}>{c.current ? <Icon name="checkmark" size={15} color={colors.text} /> : null}</View>
      <Text style={s.text} numberOfLines={1}>{c.label}</Text>
    </Pressable>
  )
  const more = (
    <Pressable style={({ pressed }) => [s.item, pressed && s.pressed]} onPress={() => { haptic('selection'); close(onMore) }} accessibilityRole="menuitem">
      <View style={s.check}><Icon name="slider.horizontal.3" size={15} color={colors.text2} /></View>
      <Text style={s.text}>All models and backup…</Text>
    </Pressable>
  )
  const models = (
    <>
      <View style={s.group}>{recent.slice(0, 4).map((c) => row(c, `r-${c.provider}/${c.model}`))}</View>
      <View style={s.group}>
        {groups.map((g) => (
          <Pressable key={g.title} style={({ pressed }) => [s.item, pressed && s.pressed]} onPress={() => { haptic('selection'); setList({ tier: list?.tier, source: g.title }) }} accessibilityRole="menuitem">
            <View style={s.check}><Icon name="square.stack.3d.up" size={15} color={colors.text2} /></View>
            <Text style={s.text} numberOfLines={1}>{g.title}</Text>
            <Icon name="chevron.right" size={12} color={colors.text3} />
          </Pressable>
        ))}
        {!list && more}
      </View>
    </>
  )
  const back = (title: string, to: typeof list) => (
    <Pressable style={({ pressed }) => [s.item, pressed && s.pressed]} onPress={() => { haptic('selection'); setList(to) }} accessibilityRole="button" accessibilityLabel="Back">
      <View style={s.check}><Icon name="chevron.left" size={15} color={colors.text2} /></View>
      <Text style={[s.text, s.head]} numberOfLines={1}>{title}</Text>
    </Pressable>
  )
  return (
    <Modal transparent visible={up} animationType="none" statusBarTranslucent onRequestClose={() => close()}>
      <GestureHandlerRootView style={StyleSheet.absoluteFill}>
        <Animated.View style={[StyleSheet.absoluteFill, s.dim, dim]}><Pressable style={StyleSheet.absoluteFill} onPress={() => close()} accessibilityLabel="Close" /></Animated.View>
        <View style={[s.stack, { paddingTop: insets.top + 12, paddingBottom: Math.max(insets.bottom - 14, 8) }]} pointerEvents="box-none">
          <GestureDetector gesture={pan}>
            <Animated.View style={[s.wrap, sheet]}>
              <Glass style={s.sheet}>
                <View style={s.grabber} />
                {shown ? (
                  <>
                    {back(shown.title, list?.tier ? { tier: list.tier } : null)}
                    <ScrollView style={{ maxHeight: screenH * 0.5 }}>{shown.items.map((c) => row(c, `${c.provider}/${c.model}`))}</ScrollView>
                  </>
                ) : list?.tier ? (
                  <>
                    {back(list.tier === 'fast' ? 'Fast model' : 'Deep model', null)}
                    {models}
                  </>
                ) : (
                  <>
                    <View style={s.modes}>
                      <View style={s.tiers}>
                        {([['One model', !routed, []], ['Fast and Deep', on.length === 2, ['fast', 'deep']]] as [string, boolean, ModelTier[]][]).map(([label, active, tiers]) => (
                          <Pressable key={label} style={[s.tier, active && s.tierOn]} onPress={() => { if (!active) change(withTiers(policy, now, tiers)) }} accessibilityRole="button" accessibilityState={{ selected: active }}>
                            <Text style={[s.tierText, active && { color: colors.text, fontWeight: '600' }]} numberOfLines={1}>{label}</Text>
                          </Pressable>
                        ))}
                      </View>
                      {(['fast', 'deep'] as const).map((t) => {
                        const lit = on.includes(t)
                        return (
                          <Pressable key={t} style={[s.toggle, lit && { backgroundColor: colors.text }]} hitSlop={4} onPress={() => change(toggleTier(policy, now, t))}
                            accessibilityRole="switch" accessibilityState={{ checked: lit }} accessibilityLabel={t === 'fast' ? 'Fast model' : 'Deep model'}>
                            <Icon name={t === 'fast' ? (lit ? 'bolt.fill' : 'bolt') : 'brain'} size={17} color={lit ? colors.bg : colors.text2} />
                          </Pressable>
                        )
                      })}
                    </View>
                    {(routed ? on : [undefined]).map((t) => (
                      <ThinkingSlider key={t ?? 'one'} bare short={on.length === 2} bot={bot} tier={t} model={tierModel(policy, now, t)}
                        onLevel={(level) => void setThinking(bot.profile, level, t).catch(failed('Thinking'))} onModel={t && (() => setList({ tier: t }))} />
                    ))}
                    {routed ? <View style={s.group}>{more}</View> : models}
                  </>
                )}
              </Glass>
            </Animated.View>
          </GestureDetector>
        </View>
      </GestureHandlerRootView>
    </Modal>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  round: { width: sizes.inner, height: sizes.inner, borderRadius: sizes.inner / 2, alignItems: 'center', justifyContent: 'center', marginLeft: 8 },
  pill: { height: sizes.inner, borderRadius: sizes.inner / 2, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, marginLeft: 8, maxWidth: 170 },
  name: { color: colors.text2, fontSize: 14, fontFamily: font.text, flexShrink: 1 },
  pressedBtn: { transform: [{ scale: 0.94 }] },
  dim: { backgroundColor: 'rgba(0,0,0,0.42)' },
  stack: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: 8 },
  wrap: { borderRadius: 44, backgroundColor: colors.glass, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 30, shadowOffset: { width: 0, height: -4 } },
  sheet: { borderRadius: 44, overflow: 'hidden', paddingHorizontal: 14, paddingBottom: 14, gap: 10 },
  grabber: { alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: colors.text3, marginTop: 7 },
  modes: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4, paddingTop: 4 },
  toggle: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.subtle },
  tiers: { flex: 1, flexDirection: 'row', padding: 3, borderRadius: 20, backgroundColor: colors.subtle },
  tier: { flex: 1, height: 34, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  tierOn: { backgroundColor: colors.selected },
  tierText: { color: colors.text2, fontSize: 14 },
  group: { backgroundColor: colors.subtle, borderRadius: 22, overflow: 'hidden' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, height: 48 },
  check: { width: 20, alignItems: 'center' },
  pressed: { backgroundColor: colors.pressed },
  text: { color: colors.text, fontSize: 17, flex: 1 },
  head: { fontWeight: '600' },
}))
