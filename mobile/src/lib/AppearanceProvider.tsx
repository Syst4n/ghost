import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { Appearance, Platform, useColorScheme } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SplashScreen from 'expo-splash-screen'
import { appearanceKey, resolveAppearance, storedPreference, type AppearancePreference } from '@shared/lib/appearance'
import { darkColors, lightColors, PaletteContext } from '../theme'

const local = storedPreference(() => AsyncStorage.getItem(appearanceKey), value => AsyncStorage.setItem(appearanceKey, value))
const PreferenceContext = createContext<{ choice: AppearancePreference; select: (choice: AppearancePreference) => void } | null>(null)
export const useAppearancePreference = () => useContext(PreferenceContext)!

if (Platform.OS !== 'web') void SplashScreen.preventAutoHideAsync().catch(() => {})

function applyNative(choice: AppearancePreference) {
  if (Platform.OS !== 'web') Appearance.setColorScheme(choice === 'system' ? 'auto' : choice)
}

/**
 * Light, Dark or System for the whole app.
 *
 * Switching was slow and laggy (Owner, 8 Dec 2026). A tap set the native look first (glass, keyboard, menus), then
 * redrew every open screen (Home's chat, Bots, Routines, Settings) before the picker itself could show the tap. The
 * picker froze, and the native parts showed the new look over the old colours until the redraw finished. Now the
 * picker shows the tap on the next frame, the screens are redrawn in the new colours right after it, and the native
 * look changes in the same commit as the colours.
 */
export function AppearanceProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme()
  // What the picker shows, and what the screens are drawn with (one frame behind the picker when it changes).
  const [choice, setChoice] = useState<AppearancePreference | null>(null)
  const [drawn, setDrawn] = useState<AppearancePreference | null>(null)
  useEffect(() => {
    let mounted = true
    void local.load().then(saved => {
      if (mounted) { applyNative(saved); setChoice(saved); setDrawn(saved) }
    })
    return () => { mounted = false }
  }, [])
  // Light or Dark: native views (Liquid Glass, the keyboard, system menus) switch in the commit that shows the new
  // colours, not before it. System is applied when it is picked, since only iOS knows which look that means.
  useLayoutEffect(() => {
    if (drawn !== null && drawn !== 'system') applyNative(drawn)
  }, [drawn])
  const ready = choice !== null
  useEffect(() => {
    if (ready && Platform.OS !== 'web') SplashScreen.hide()
  }, [ready])
  if (choice === null || drawn === null) return null
  const scheme = resolveAppearance(drawn, system)
  function select(next: AppearancePreference) {
    if (next === 'system') applyNative(next)
    setChoice(next)
    void local.save(next)
    // Two frames: the picker's change is drawn first, then the whole app in the new colours.
    requestAnimationFrame(() => requestAnimationFrame(() => setDrawn(next)))
  }
  return (
    <PreferenceContext.Provider value={{ choice, select }}>
      <PaletteContext.Provider value={scheme === 'light' ? lightColors : darkColors}>{children}</PaletteContext.Provider>
    </PreferenceContext.Provider>
  )
}
