/**
 * Settings is one sheet with its own stack of pages: a page inside it slides in and swiping right
 * goes back one page; pulling down closes the whole sheet from any page. Both are iOS's own gestures (a navigation
 * controller inside a page sheet). A page opened from here needs its route in this folder: one outside opens a second sheet.
 */
import { Stack } from 'expo-router'
import { SubPage } from '../../components/SheetHeader'
import { useColors } from '../../theme'

/** The main page is always underneath, also when a link opens one of the others. */
export const unstable_settings = { anchor: 'index' }

export default function SettingsLayout() {
  const colors = useColors()
  return (
    <Stack screenOptions={{ headerShown: false, statusBarStyle: colors.scheme === 'light' ? 'dark' : 'light', contentStyle: { backgroundColor: colors.sheet } }}
      screenLayout={({ route, children }) => <SubPage.Provider value={route.name !== 'index'}>{children}</SubPage.Provider>} />
  )
}
