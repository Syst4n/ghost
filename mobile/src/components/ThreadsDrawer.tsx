/**
 * The thread list as a side column under the main screen (Contributor, 19 Dec 2026), like the Mac's: a swipe from the left
 * slides the main screen to the right and the list is there underneath, moving a little slower (parallax), the way
 * iOS apps open a sidebar. `progress` runs 0 (closed) to 1 (open) and follows your finger; letting go springs with the
 * speed you swiped at. It is always mounted, so nothing is built in the middle of a swipe.
 */
import { StyleSheet, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { ThreadList } from './ThreadsPage'
import { useColors } from '../theme'

/** How far the main screen moves aside: most of the phone, as wide as the Mac's column at most. */
export const drawerWidth = (screen: number) => Math.min(Math.round(screen * 0.84), 360)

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

export function ThreadsDrawer({ progress, onOpen, onClose, onSettled }: {
  progress: SharedValue<number>; onOpen: (key: string) => void; onClose: () => void; onSettled: (open: boolean) => void
}) {
  const { width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const panelW = drawerWidth(width)
  const start = useSharedValue(1)
  // A swipe to the left on the list closes it, as it opened.
  const pan = usePanGesture({
    activeOffsetX: [-12, 10000],
    failOffsetY: [-12, 12],
    onActivate: () => { 'worklet'; start.value = progress.value },
    onUpdate: (e) => { 'worklet'; progress.value = Math.max(0, Math.min(1, start.value + e.translationX / panelW)) },
    onDeactivate: (e) => {
      'worklet'
      const to = drawerTarget(progress.value, e.velocityX, panelW)
      progress.value = withSpring(to, drawerSpring(e.velocityX / panelW))
      scheduleOnRN(onSettled, to === 1)
    },
  })
  const look = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.15, 1], [0, 0.6, 1]),
    transform: [{ translateX: interpolate(progress.value, [0, 1], [-panelW * 0.28, 0]) }],
  }))
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.panel, { width: panelW, paddingTop: insets.top, backgroundColor: colors.bg }, look]}>
        <View style={{ flex: 1 }}>
          <ThreadList onOpen={onOpen} onClose={onClose} />
        </View>
      </Animated.View>
    </GestureDetector>
  )
}

const styles = StyleSheet.create({
  panel: { position: 'absolute', left: 0, top: 0, bottom: 0 },
})
