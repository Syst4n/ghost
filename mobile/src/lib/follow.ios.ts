/**
 * Follows an answer while it is written (lib/chase), on the thread that draws the screen. From the app's own code each
 * busy moment held the chat still: 44 % of the time while a long answer came in, and once for 0.3 s (Owner's iPhone,
 * 30 Dec 2026). The app only says where the end is; the frames, and stopping under your finger, need nothing from it.
 */
import { useCallback, useEffect, useRef } from 'react'
import Animated, { scrollTo, useAnimatedRef, useEvent, useFrameCallback, useScrollOffset, useSharedValue, type FrameInfo } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { FRAME_MAX_MS, chaseStep, whereNow } from './chase'
import { chatFrozen } from './chatFreeze'
import type { Follow, FollowOptions } from './follow.types'

export function useFollow(options: FollowOptions): Follow {
  const view = useAnimatedRef<Animated.ScrollView>()
  const seen = useScrollOffset(view)
  const on = useSharedValue(false)
  const fresh = useSharedValue(false)
  const target = useSharedValue(0)
  const at = useSharedValue(0)
  const before = useSharedValue(0)
  const speed = useSharedValue(0)
  const active = useRef(false)
  const opts = useRef(options)
  opts.current = options

  const rested = useCallback((y: number) => {
    if (!active.current) return
    active.current = false
    frames.current?.setActive(false)
    opts.current.onRest(y)
  }, [])
  const step = useCallback((info: FrameInfo) => {
    'worklet'
    if (!on.value) return
    if (chatFrozen.value) { on.value = false; scheduleOnRN(rested, seen.value); return }
    if (fresh.value) {
      fresh.value = false
      at.value = seen.value
      before.value = seen.value
      speed.value = 0
    }
    const now = whereNow(at.value, before.value, seen.value)
    const next = chaseStep(now, speed.value, target.value, Math.min(info.timeSincePreviousFrame ?? 16, FRAME_MAX_MS) / 1000)
    const there = Math.abs(target.value - next.at) < 0.5 && Math.abs(next.speed) < 5
    before.value = now
    at.value = there ? target.value : next.at
    speed.value = next.speed
    scrollTo(view, 0, at.value, false)
    if (there) { on.value = false; scheduleOnRN(rested, at.value) }
  }, [at, before, fresh, on, rested, seen, speed, target, view])
  const frame = useFrameCallback(step, false)
  const frames = useRef(frame)
  frames.current = frame

  // Your finger stops it right here, also while the app itself is busy.
  const drag = useEvent(() => {
    'worklet'
    on.value = false
  }, ['onScrollBeginDrag'])
  useEffect(() => view.observe((tag) => {
    const handler = (drag as unknown as { workletEventHandler: { registerForEvents: (tag: number) => void; unregisterFromEvents: (tag: number) => void } }).workletEventHandler
    if (!tag) return
    handler.registerForEvents(tag)
    return () => handler.unregisterFromEvents(tag)
  }), [drag, view])

  const follow = useRef<Follow>({
    aim: () => { target.value = Math.max(0, opts.current.end()) },
    go: () => {
      if (active.current || !opts.current.free()) return
      active.current = true
      follow.aim()
      fresh.value = true
      on.value = true
      frames.current.setActive(true)
    },
    stop: () => {
      if (!active.current) return
      active.current = false
      on.value = false
      frames.current.setActive(false)
    },
    running: () => active.current,
    attach: (ref) => { view(ref) },
  }).current
  useEffect(() => () => follow.stop(), [follow])
  return follow
}
