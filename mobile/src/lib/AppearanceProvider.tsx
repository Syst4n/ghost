import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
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

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme()
  const [choice, setChoice] = useState<AppearancePreference | null>(null)
  useEffect(() => {
    let mounted = true
    void local.load().then(saved => {
      if (mounted) { applyNative(saved); setChoice(saved) }
    })
    return () => { mounted = false }
  }, [])
  const ready = choice !== null
  useEffect(() => {
    if (ready && Platform.OS !== 'web') SplashScreen.hide()
  }, [ready])
  if (choice === null) return null
  const scheme = resolveAppearance(choice, system)
  function select(next: AppearancePreference) {
    applyNative(next)
    setChoice(next)
    void local.save(next)
  }
  return (
    <PreferenceContext.Provider value={{ choice, select }}>
      <PaletteContext.Provider value={scheme === 'light' ? lightColors : darkColors}>{children}</PaletteContext.Provider>
    </PreferenceContext.Provider>
  )
}
