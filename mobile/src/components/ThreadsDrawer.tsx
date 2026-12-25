/**
 * The thread list as a side column (Owner, 19 Dec 2026), like the Mac's: a swipe from the left and it glides in over
 * the main screen, which sinks into the background. Its right side melts away instead of ending in an edge (Owner,
 * 24 Dec 2026, KHA-159). `progress` runs 0 (closed) to 1 (open) and follows your finger; letting go springs with the
 * speed you swiped at. It is always mounted, so nothing is built in the middle of a swipe.
 */
import { useMemo } from 'react'
import { StyleSheet, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { GestureDetector, usePanGesture, type PanGestureActiveEvent } from 'react-native-gesture-handler'
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { LinearGradient } from 'expo-linear-gradient'
import { PageSwipe } from '../lib/pageSwipe'
import { useSteady } from '../lib/steady'
import { ThreadList } from './ThreadsPage'
import { useColors } from '../theme'

/** How wide the list is: most of the phone, as wide as the Mac's column at most. A swipe this long opens it. */
export const drawerWidth = (screen: number) => Math.min(Math.round(screen * 0.84), 360)

/** How far to the left the list starts, and how far its background reaches past it while it melts away. */
const GLIDE_IN = 72
const MELT = 72

/** A critically damped spring, as UIKit's own sidebar: no bounce, no snap. */
export function drawerSpring(velocity = 0) {
  'worklet'
  return { duration: 480, dampingRatio: 1, velocity }
}

/** Where a let-go lands: past a third, or a flick that way. */
export function drawerTarget(progress: number, velocityX: number, width: number) {
  'worklet'
  const flick = velocityX / width
  if (Math.abs(flick) > 0.5) return flick > 0 ? 1 : 0
  return progress > 0.4 ? 1 : 0
}

export function ThreadsDrawer({ open, progress, onOpen, onClose, onSettled }: {
  open: boolean; progress: SharedValue<number>; onOpen: (key: string) => void; onClose: () => void; onSettled: (open: boolean) => void
}) {
  const { width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const panelW = drawerWidth(width)
  const start = useSharedValue(1)
  // A swipe to the left on the list closes it, as it opened.
  const { settled } = useSteady({ settled: onSettled })
  // Made once, see lib/steady.ts.
  const pan = usePanGesture(useMemo(() => ({
    activeOffsetX: [-12, 10000],
    failOffsetY: [-12, 12],
    onActivate: () => { 'worklet'; start.value = progress.value },
    onUpdate: (e: PanGestureActiveEvent) => { 'worklet'; progress.value = Math.max(0, Math.min(1, start.value + e.translationX / panelW)) },
    onDeactivate: (e: PanGestureActiveEvent) => {
      'worklet'
      const to = drawerTarget(progress.value, e.velocityX, panelW)
      progress.value = withSpring(to, drawerSpring(e.velocityX / panelW))
      scheduleOnRN(settled, to === 1)
    },
  }), [panelW]))
  const look = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.7], [0, 1], 'clamp'),
    transform: [{ translateX: interpolate(progress.value, [0, 1], [-GLIDE_IN, 0]) }],
  }))
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.panel, { width: panelW, paddingTop: insets.top }, look]} pointerEvents={open ? 'auto' : 'none'}
        accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}>
        <LinearGradient colors={[colors.bg, colors.bg, colors.bg + '00']} locations={[0, 0.8, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
          style={[styles.back, { width: panelW + MELT }]} pointerEvents="none" />
        <View style={{ flex: 1 }}>
          {/* A row's own swipe (archive, end, pin) wins over closing the list. */}
          <PageSwipe.Provider value={pan}><ThreadList onOpen={onOpen} onClose={onClose} /></PageSwipe.Provider>
        </View>
      </Animated.View>
    </GestureDetector>
  )
}

const styles = StyleSheet.create({
  back: { position: 'absolute', left: -GLIDE_IN, top: 0, bottom: 0 },
  panel: { position: 'absolute', left: 0, top: 0, bottom: 0 },
})
