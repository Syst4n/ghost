import { memo } from 'react'
import { Image } from 'expo-image'
import Svg, { G, Path, Rect } from 'react-native-svg'
import { PATHS, TILT, eyeColor, isPale } from '@shared/lib/avatarShapes'
import { useColors } from '../theme'
import type { Bot } from '@shared/types'
import { hub } from '../lib/hub'

/** The Ghost Bot mascot, drawn natively from the same shapes as the PC app. */
export const Avatar = memo(function Avatar({ bot, size = 44 }: { bot: Pick<Bot, 'color' | 'shape' | 'avatar'>; size?: number }) {
  const colors = useColors()
  if (bot.avatar) {
    return <Image source={{ uri: hub.media(bot.avatar) }} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" transition={120} cachePolicy="memory-disk" />
  }
  const d = PATHS[bot.shape] ?? PATHS.pebble!
  const tilt = TILT[bot.shape] ?? 0
  // Near-white bots turn black in light mode instead of disappearing into the page (Owner, 4 Dec 2026).
  const swap = colors.scheme === 'light' && isPale(bot.color)
  const body = swap ? '#161616' : bot.color
  const eye = swap ? '#f5f5f5' : eyeColor(bot.color)
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <G rotation={tilt} origin="50, 50">
        <Path d={d} fill={body} />
        {/* Bigger eyes, matching the PC (Owner, 29 Nov 2026). */}
        <G fill={eye}>
          <Rect x={33} y={41} width={11} height={23} rx={5} rotation={-9} origin="39, 52" />
          <Rect x={54} y={41} width={11} height={23} rx={5} rotation={-9} origin="60, 52" />
        </G>
      </G>
    </Svg>
  )
})
