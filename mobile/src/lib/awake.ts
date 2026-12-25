/**
 * Whether a page can be seen right now. Home stays in memory under a chat, another page or a pushed screen (Take over,
 * Settings), and its endless animations made the app update the whole screen on every frame there too (KHA-153).
 */
import { createContext, useContext } from 'react'
import { useIsFocused } from 'expo-router'

/** False while the page holding it is swiped away or covered inside its own screen. */
export const PageShown = createContext(true)

export function useAwake(): boolean {
  const shown = useContext(PageShown)
  const focused = useIsFocused()
  return shown && focused
}
