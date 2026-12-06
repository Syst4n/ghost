import { useEffect } from 'react'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'
import { GHOST_PATH } from '@shared/lib/ghostLogo'
import { useColors } from '../theme'

const ease = Easing.bezier(0.4, 0, 0.2, 1)

/** The Ghost Bot logo in the text colour. `animated` makes it float, like the PC loading screen. */
export function GhostLogo({ size = 96, animated = false }: { size?: number; animated?: boolean }) {
  const colors = useColors()
  const still = useReducedMotion()
  const t = useSharedValue(0)
  useEffect(() => {
    if (animated && !still) t.value = withRepeat(withTiming(1, { duration: 1200, easing: ease }), -1, true)
  }, [animated, still, t])
  const lift = size * (22 / 512)
  const body = useAnimatedStyle(() => ({ transform: [{ translateY: -lift * t.value }] }))
  const ghost = (
    <Svg width={size} height={size} viewBox="0 0 512 512">
      <Path d={GHOST_PATH} fill={colors.text} fillRule="evenodd" />
    </Svg>
  )
  return animated ? <Animated.View style={body}>{ghost}</Animated.View> : ghost
}
