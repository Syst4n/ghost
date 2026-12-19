/**
 * The thread list as a floating Liquid Glass panel that slides in from the left (Contributor, 19 Dec 2026), like the side
 * column of the Mac app. `progress` runs 0 (away) to 1 (open); the main screen's swipe from the left drives it, and a
 * swipe back, a tap beside it or picking a thread closes it.
 */
import { StyleSheet, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Pressable } from 'react-native'
import { Glass } from './Glass'
import { ThreadList } from './ThreadsPage'

/** The panel's width: most of the phone, as wide as the Mac's column at most. */
export const drawerWidth = (screen: number) => Math.min(screen - 44, 380)

export const DRAWER_GLIDE = { duration: 300 }

export function ThreadsDrawer({ progress, shown, onClosed, onOpen }: {
  progress: SharedValue<number>; shown: boolean; onClosed: () => void; onOpen: (key: string) => void
}) {
  const { width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const panelW = drawerWidth(width)
  const start = useSharedValue(1)
  const close = () => { progress.value = withTiming(0, DRAWER_GLIDE, (done) => { if (done) scheduleOnRN(onClosed) }) }
  const pan = usePanGesture({
    activeOffsetX: [-14, 10000],
    failOffsetY: [-12, 12],
    onActivate: () => { 'worklet'; start.value = progress.value },
    onUpdate: (e) => { 'worklet'; progress.value = Math.max(0, Math.min(1, start.value + e.translationX / panelW)) },
    onDeactivate: (e) => {
      'worklet'
      if (progress.value < 0.6 || e.velocityX < -500) progress.value = withTiming(0, DRAWER_GLIDE, (done) => { if (done) scheduleOnRN(onClosed) })
      else progress.value = withTiming(1, DRAWER_GLIDE)
    },
  })
  const scrim = useAnimatedStyle(() => ({ opacity: progress.value * 0.5 }))
  const panel = useAnimatedStyle(() => ({ transform: [{ translateX: (progress.value - 1) * (panelW + 16) }] }))
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={shown ? 'auto' : 'none'}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrim]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" accessibilityLabel="Close threads" />
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.panel, { width: panelW, top: insets.top + 4, bottom: Math.max(insets.bottom, 10) }, panel]}
          accessibilityViewIsModal={shown}>
          <Glass style={styles.glass}>
            <ThreadList onOpen={onOpen} onClose={close} />
          </Glass>
        </Animated.View>
      </GestureDetector>
    </View>
  )
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: '#000' },
  panel: { position: 'absolute', left: 8, shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 24, shadowOffset: { width: 6, height: 0 } },
  glass: { flex: 1, borderRadius: 34, overflow: 'hidden' },
})
