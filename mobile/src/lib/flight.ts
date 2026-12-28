/**
 * A bot's picture on its way from the Bots list to the top of its chat, and back (Owner, 24 Dec 2026, KHA-161).
 * It follows the chat's own slide, so dragging the chat back takes the picture along.
 */
import { createContext, type ComponentRef, type RefObject } from 'react'
import type { View } from 'react-native'
import type { SharedValue } from 'react-native-reanimated'
import { create } from 'zustand'
import type { Bot } from '@shared/types'

/** `face`: the picture itself, to look again where it is. */
export type Rect = { x: number; y: number; size: number; face?: FaceRef }
export type Flight = { key: string; bot: Bot; from: Rect }

export const useFlight = create<{ flight: Flight | null; start: (f: Flight) => void; aim: () => void; land: () => void }>((set, get) => ({
  flight: null,
  start: (flight) => set({ flight }),
  // The place read at the tap is a few points off: a pressed row is drawn a little smaller, and the list can have moved
  // since. The picture landed beside its row and then jumped onto it (Owner, 27 Dec 2026).
  aim: () => {
    const flight = get().flight
    if (!flight?.from.face) return
    flightRect(flight.from.face, (now) => {
      const { from } = flight
      if (get().flight !== flight || !now || (now.x === from.x && now.y === from.y && now.size === from.size)) return
      set({ flight: { ...flight, from: now } })
    })
  },
  land: () => { if (get().flight) set({ flight: null }) },
}))

/** Where the open chat is: 0 in place, the screen's width when it is away. Set around the chat over the pages. */
export const FlightX = createContext<SharedValue<number> | null>(null)

/** The bot at the top of a chat: its size, and how far under the status bar it starts. */
export const HERO_AVATAR = 62
export const HERO_TOP = 4

/** Where a picture is on the screen now; opens without a flight when that can't be read. */
export type FaceRef = RefObject<ComponentRef<typeof View> | null>
export function flightRect(ref: FaceRef, done: (rect?: Rect) => void) {
  const view = ref.current
  if (!view) { done(); return }
  view.measureInWindow((x, y, w) => done(Number.isFinite(x) && Number.isFinite(y) && w > 0 ? { x, y, size: w, face: ref } : undefined))
}
