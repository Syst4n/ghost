import { createContext, useContext } from 'react'
import type { usePanGesture } from 'react-native-gesture-handler'

export type PagePan = ReturnType<typeof usePanGesture>

/**
 * The sideways swipe of the main screen: it moves between Threads, Bots and Routines, or closes a chat opened over
 * them. A message's own swipe (reply, times) wins over it when the finger starts on the message.
 */
export const PageSwipe = createContext<PagePan | null>(null)
export const usePageSwipe = () => useContext(PageSwipe)

/** The message's own swipe (reply, times), for something inside a message that scrolls sideways and must win over it. */
export const MessageSwipe = createContext<PagePan | null>(null)
export const useMessageSwipe = () => useContext(MessageSwipe)
