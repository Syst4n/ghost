import type { GestureResponderEvent } from 'react-native'

/** Where a held row starts on screen, so its menu can lift out of it. */
export function heldAt(e: GestureResponderEvent, done: (y: number) => void) {
  const fallback = e.nativeEvent.pageY - 40
  const target = e.currentTarget as unknown as { measureInWindow?: (cb: (x: number, y: number) => void) => void } | null
  if (target?.measureInWindow) target.measureInWindow((_x, y) => done(Number.isFinite(y) ? y : fallback))
  else done(fallback)
}
