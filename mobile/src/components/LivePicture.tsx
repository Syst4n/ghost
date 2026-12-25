/**
 * The moving picture of a bot's browser on the take-over screen. It keeps its own state: up to 40 pictures a second used
 * to draw the whole screen again, buttons included, on the thread that also follows the finger (KHA-151).
 */
import { useSyncExternalStore } from 'react'
import { Image } from 'expo-image'
import type { LatestPicture } from '@shared/lib/latestPicture'

export function LivePicture({ from, w, h, label, seen }: {
  from: LatestPicture; w: number; h: number; label: string; seen: (n?: number) => void
}) {
  const picture = useSyncExternalStore(from.listen, from.get)
  if (!picture) return null
  return <Image source={{ uri: picture.uri }} style={{ width: w, height: h }} contentFit="fill" transition={0}
    cachePolicy="none" onLoad={() => seen(picture.n)} pointerEvents="none" accessibilityLabel={label} />
}
