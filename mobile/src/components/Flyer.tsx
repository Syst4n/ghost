/** Draws the bot's picture between its place in the list and the top of its chat (lib/flight.ts). */
import { useWindowDimensions } from 'react-native'
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { HERO_AVATAR, HERO_TOP, useFlight, type Flight } from '../lib/flight'
import { Avatar } from './Avatar'

export function Flyer({ x }: { x: SharedValue<number> }) {
  const flight = useFlight((st) => st.flight)
  return flight ? <Flying key={flight.key} flight={flight} x={x} /> : null
}

function Flying({ flight: { bot, from }, x }: { flight: Flight; x: SharedValue<number> }) {
  const { width } = useWindowDimensions()
  const top = useSafeAreaInsets().top + HERO_TOP
  const left = (width - HERO_AVATAR) / 2
  // Drawn at the larger of the two sizes and only ever made smaller, so it stays sharp.
  const size = Math.max(HERO_AVATAR, from.size)
  const style = useAnimatedStyle(() => {
    // The chat is dropped 2 points before the edge (index.tsx): be home by then, not 2 points short of it.
    const away = Math.min(1, Math.abs(x.value) / (width - 2))
    const now = interpolate(away, [0, 1], [HERO_AVATAR, from.size])
    return {
      // Once the chat is in place its own bot takes over.
      opacity: x.value === 0 ? 0 : 1,
      transform: [
        { translateX: interpolate(away, [0, 1], [left, from.x]) - (size - now) / 2 },
        { translateY: interpolate(away, [0, 1], [top, from.y]) - (size - now) / 2 },
        { scale: now / size },
      ],
    }
  })
  return (
    <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: size, height: size }, style]} pointerEvents="none"
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Avatar bot={bot} size={size} />
    </Animated.View>
  )
}
