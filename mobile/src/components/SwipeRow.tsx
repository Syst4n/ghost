/**
 * A row you can swipe, the same for bots and threads (KHA-161). To the right: a blue circle grows into a pill behind
 * the row, and letting go past the line does it (mark a bot read, pin a thread). To the left: up to two round buttons;
 * the row stays open until you tap one, tap the row, or open another row. A vertical move keeps scrolling.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { GestureDetector, usePanGesture, type PanGestureActiveEvent } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import type { SFSymbol } from 'expo-symbols'
import { haptic } from '../lib/haptics'
import { usePageSwipe } from '../lib/pageSwipe'
import { softTiming } from '../lib/soft'
import { useSteady } from '../lib/steady'
import { themedStyles } from '../theme'
import { Icon } from './Icon'
import { PressScale } from './Motion'

export type SwipeAction = { label: string; icon: SFSymbol; color: string; onPress: () => void }
const MARK_AT = 84
const ACTION = 50
/** Settles without overshoot: no spring wobble when a row opens, closes or flips read/unread. */
const calm = softTiming(360)
/**
 * Only one row stays swiped open: opening another closes the last one. Rows are kept by a stable handle, not by
 * their close function: that function is new on every render, so the old check sometimes took the row itself for
 * "another row" and closed it again right after it opened (most often after a swipe right had re-drawn it).
 */
let openRow: { current: { close: () => void } } | null = null
export function SwipeRow({ pill, actions, onDrag, children }: {
  /** What a swipe to the right does. */
  pill: { icon: SFSymbol; onPress: () => void }
  /** The round buttons a swipe to the left uncovers, at most two; none: the row doesn't go left. */
  actions: SwipeAction[]
  onDrag: () => void; children: ReactNode
}) {
  const OPEN_AT = actions.length ? -(ACTION * actions.length + 10 * (actions.length - 1) + 20) : 0
  const s = useStyles()
  const x = useSharedValue(0)
  const start = useSharedValue(0)
  const armed = useSharedValue(false)
  const dragging = useSharedValue(false)
  const [opened, setOpened] = useState(false)
  const velocity = useSharedValue(0)
  const me = useRef({ close: () => {} })
  const close = () => { x.value = withTiming(0, calm); setOpened(false) }
  me.current.close = close
  const didOpen = () => {
    if (openRow && openRow !== me) openRow.current.close()
    openRow = me
    setOpened(true)
  }
  const didClose = () => { if (openRow === me) openRow = null; setOpened(false) }
  const pager = usePageSwipe()
  const { drag, tick, act: mark, didOpen: opens, didClose: closes } = useSteady({ drag: onDrag, tick: () => haptic('light'), act: pill.onPress, didOpen, didClose })
  // Made once per row, see lib/steady.ts.
  const pan = usePanGesture(useMemo(() => ({
    activeOffsetX: [-18, 18],
    failOffsetY: [-10, 10],
    // The row's own swipe wins over moving to the next page.
    block: pager ?? undefined,
    onActivate: () => {
      'worklet'
      start.value = x.value
    },
    onUpdate: (e: PanGestureActiveEvent) => {
      'worklet'
      const t = start.value + e.translationX
      velocity.value = e.velocityX
      if (!dragging.value) {
        dragging.value = true
        scheduleOnRN(drag)
      }
      if (t < 0) {
        // to the left: the buttons come out, with a little give past them
        x.value = t > OPEN_AT ? t : OPEN_AT + (t - OPEN_AT) * 0.15
        armed.value = false
        return
      }
      x.value = t < MARK_AT * 2 ? t : MARK_AT * 2 + (t - MARK_AT * 2) * 0.15
      const over = t >= MARK_AT && start.value === 0
      if (over !== armed.value) {
        armed.value = over
        if (over) scheduleOnRN(tick)
      }
    },
    onFinalize: () => {
      'worklet'
      if (armed.value) scheduleOnRN(mark)
      if (dragging.value) scheduleOnRN(drag)
      // Stays open past a third of the way, or after a quick flick left; a flick right closes it.
      const open = OPEN_AT < 0 && x.value < 0 && (x.value < OPEN_AT / 3 || velocity.value < -350) && velocity.value < 350
      armed.value = false
      dragging.value = false
      velocity.value = 0
      x.value = withTiming(open ? OPEN_AT : 0, calm)
      scheduleOnRN(open ? opens : closes)
    },
  }), [pager, OPEN_AT]))
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }))
  // The pill sits in the gap the row leaves: a circle first, then it stretches with the finger.
  const grow = useAnimatedStyle(() => ({
    width: Math.max(0, x.value - 24),
    opacity: interpolate(x.value, [10, 40], [0, 1], 'clamp'),
    transform: [{ scale: interpolate(x.value, [10, MARK_AT], [0.6, 1], 'clamp') }],
  }))
  // Swiping left uncovers the buttons the same way swiping right uncovers the pill (Owner, 8 Dec 2026): they sit in
  // the gap the row leaves, that gap widens with the finger, and each button grows from 0.6 as its own room opens.
  const gap = useAnimatedStyle(() => ({
    width: Math.max(0, -x.value - 20),
    opacity: interpolate(x.value, [-10, -40], [0, 1], 'clamp'),
  }))
  const lastGrow = useAnimatedStyle(() => ({ transform: [{ scale: interpolate(-x.value, [10, 20 + ACTION], [0.6, 1], 'clamp') }] }))
  const firstGrow = useAnimatedStyle(() => ({ transform: [{ scale: interpolate(-x.value, [30 + ACTION, 30 + ACTION * 2], [0.6, 1], 'clamp') }] }))
  const act = (fn: () => void) => { haptic('selection'); close(); didClose(); fn() }
  return (
    <GestureDetector gesture={pan}>
      <View>
        <Animated.View style={[s.markPill, grow]} pointerEvents="none">
          <Icon name={pill.icon} size={22} color="#fff" />
        </Animated.View>
        <Animated.View style={[s.actions, gap]} pointerEvents={opened ? 'box-none' : 'none'}>
          {actions.map((a, i) => (
            <Animated.View key={a.label} style={i === actions.length - 1 ? lastGrow : firstGrow}>
              <PressScale onPress={() => act(a.onPress)} scaleTo={0.9} style={[s.action, { backgroundColor: a.color }]} accessibilityRole="button" accessibilityLabel={a.label}>
                <Icon name={a.icon} size={20} color="#fff" />
              </PressScale>
            </Animated.View>
          ))}
        </Animated.View>
        <Animated.View style={slide}>
          {children}
          {/* While the buttons show, a tap on the row only closes it. */}
          {opened && <Pressable style={StyleSheet.absoluteFill} onPress={() => { close(); didClose() }} accessibilityLabel="Close actions" />}
        </Animated.View>
      </View>
    </GestureDetector>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  actions: { position: 'absolute', right: 12, top: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 10, overflow: 'hidden' },
  action: { width: ACTION, height: ACTION, borderRadius: ACTION / 2, alignItems: 'center', justifyContent: 'center' },
  markPill: { position: 'absolute', left: 12, top: 12, bottom: 12, minWidth: 0, borderRadius: 40, backgroundColor: colors.actionBlue, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
}))
