/**
 * Pull a list down past PULL_SEARCH and let go to open Search (Owner, 8 Dec 2026, on Bots; Contributor, 18 Dec 2026, also on
 * Threads). A magnifier fades in as you pull, with a tick when letting go would open it.
 */
import { useRef } from 'react'
import { StyleSheet } from 'react-native'
import Animated, { interpolate, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated'
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native'
import { haptic } from '../lib/haptics'
import { Icon } from './Icon'
import { useColors } from '../theme'

/** How far the list is pulled down before letting go opens Search. */
export const PULL_SEARCH = 76

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>

/** Props for the ScrollView, and the pulled distance for the hint. */
export function usePullToSearch(search: () => void) {
  const pull = useSharedValue(0)
  const armed = useRef(false)
  return {
    pull,
    scroll: {
      alwaysBounceVertical: true,
      scrollEventThrottle: 16,
      onScroll: (e: ScrollEvent) => {
        const y = e.nativeEvent.contentOffset.y
        pull.value = Math.max(0, -y)
        const over = -y > PULL_SEARCH
        if (over !== armed.current) { armed.current = over; if (over) haptic('selection') }
      },
      onScrollEndDrag: (e: ScrollEvent) => {
        if (-e.nativeEvent.contentOffset.y > PULL_SEARCH) search()
        armed.current = false
      },
    },
  }
}

/** The magnifier that fades in while pulling. */
export function PullHint({ pull, top }: { pull: SharedValue<number>; top: number }) {
  const colors = useColors()
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(pull.value, [16, PULL_SEARCH], [0, 1], 'clamp'),
    transform: [{ scale: interpolate(pull.value, [16, PULL_SEARCH], [0.6, 1], 'clamp') }],
  }))
  return (
    <Animated.View style={[styles.hint, { top }, style]} pointerEvents="none">
      <Icon name="magnifyingglass" size={18} color={colors.text2} />
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  hint: { position: 'absolute', alignSelf: 'center', left: 0, right: 0, alignItems: 'center' },
})
