import { useEffect } from 'react'
import { View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated'
import Svg, { Ellipse, Path } from 'react-native-svg'
import { GHOST_PATH } from '@shared/lib/ghostLogo'
import { useColors } from '../theme'

const ease = Easing.bezier(0.4, 0, 0.2, 1)

/** The Ghost Bot logo in the text colour. `animated` makes it float with a soft shadow below, like the PC loading screen. */
export function GhostLogo({ size = 96, animated = false }: { size?: number; animated?: boolean }) {
  const colors = useColors()
  const still = useReducedMotion()
  const t = useSharedValue(0)
  useEffect(() => {
    if (animated && !still) t.value = withRepeat(withTiming(1, { duration: 1200, easing: ease }), -1, true)
  }, [animated, still, t])
  const lift = size * (22 / 512)
  const body = useAnimatedStyle(() => ({ transform: [{ translateY: -lift * t.value }] }))
  const shadow = useAnimatedStyle(() => ({ opacity: 0.16 - 0.08 * t.value, transform: [{ scaleX: 1 - 0.22 * t.value }] }))
  const ghost = (
    <Svg width={size} height={size} viewBox="0 0 512 512">
      <Path d={GHOST_PATH} fill={colors.text} fillRule="evenodd" />
    </Svg>
  )
  if (!animated) return ghost
  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={[{ position: 'absolute', left: 0, right: 0, top: size * (478 / 512), height: size * (28 / 512) }, shadow]}>
        <Svg width={size} height={size * (28 / 512)} viewBox="0 478 512 28">
          <Ellipse cx={256} cy={492} rx={150} ry={14} fill={colors.text} />
        </Svg>
      </Animated.View>
      <Animated.View style={body}>{ghost}</Animated.View>
    </View>
  )
}
