import { useEffect, useState } from 'react'
import { useFonts } from 'expo-font'
import { Figtree_400Regular, Figtree_400Regular_Italic, Figtree_500Medium, Figtree_600SemiBold } from '@expo-google-fonts/figtree'
import { StatusBar } from 'expo-status-bar'
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useSegments } from 'expo-router'
import { View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { useGroove } from '../lib/store'
import { startExtensions } from '../lib/extensions'
import { sheetShown, startPerfLog, touchWatch } from '../lib/perfLog'
import { UpdateBanner } from '../components/UpdateBanner'
import { ApprovalTray } from '../components/ApprovalTray'
import { GhostLogo } from '../components/GhostLogo'
import { AppearanceProvider } from '../lib/AppearanceProvider'
import { useColors } from '../theme'



/** Home is always underneath a page opened by a link. Without it, sharing something while the app was closed opened
 *  "Send to" as the only page: its X did nothing and its title sat under the notch (KHA-159). */
export const unstable_settings = { anchor: 'index' }

export default function RootLayout() {
  return <AppearanceProvider><Navigation /></AppearanceProvider>
}

/** Tells the speed log when a page opens over the main screen; on its own, so nothing else draws again for it. */
function SheetWatch() {
  const open = (useSegments() as string[]).length > 0
  useEffect(() => sheetShown(open), [open])
  return null
}

function Navigation() {
  const colors = useColors()
  const base = colors.scheme === 'light' ? DefaultTheme : DarkTheme
  const theme = { ...base, colors: { ...base.colors, background: colors.bg, card: colors.sheet, text: colors.text, border: colors.line, primary: colors.text } }
  const status = <StatusBar style={colors.scheme === 'light' ? 'dark' : 'light'} />
  const init = useGroove((s) => s.init)
  const startupReady = useGroove((s) => s.startupReady)
  const conn = useGroove((s) => s.conn)
  useEffect(() => init(), [init])
  // Widget, Share Sheet and Siri: keep their bot list current, open links Siri left while the app was starting.
  useEffect(() => startExtensions(), [])
  useEffect(() => startPerfLog(), [])
  // The reading font ships inside the app bundle, so this takes a moment. The logo stays until Home is fully
  // loaded (its chat and the bots' pictures, see init in lib/store), at most 8 seconds when the PC is slow.
  const [fontsReady, fontsFailed] = useFonts({ Figtree_400Regular, Figtree_400Regular_Italic, Figtree_500Medium, Figtree_600SemiBold })
  const [waited, setWaited] = useState(false)
  useEffect(() => { const t = setTimeout(() => setWaited(true), 8000); return () => clearTimeout(t) }, [])
  // The same logo as the launch screen, in the same place, so the start looks like one screen.
  if (!waited && ((!fontsReady && !fontsFailed) || (!startupReady && conn !== 'unauthorized' && conn !== 'closed'))) return (
    <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
      {status}
      <GhostLogo size={120} animated />
    </View>
  )
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }} {...touchWatch}>
      <SafeAreaProvider>
        <KeyboardProvider>
          <ThemeProvider value={theme}>
            {status}
            {/* A native UINavigationController: the chat slides in and the edge swipe back is UIKit's own. */}
            <Stack screenOptions={{ statusBarStyle: colors.scheme === 'light' ? 'dark' : 'light', contentStyle: { backgroundColor: colors.bg }, headerTintColor: colors.text, headerShadowVisible: false }}>
              <Stack.Screen name="index" options={{ title: 'Ghost Bot', headerShown: false }} />
              {/* Full-height sheets are iOS page sheets ('modal'). A 'formSheet' with only the large detent let
                  react-native-screens resize the page's scroll view from native code, which drew it over the header
                  or left it empty on the iPhone. Skills and Send to, the last two half-height ones, had it too (KHA-159). */}
              {/* Chat and profile draw their own floating glass header (as on Grok Bot); the edge swipe back stays native. */}
              <Stack.Screen name="chat/[profile]" options={{ headerShown: false }} />
              <Stack.Screen name="bot/[profile]" options={{ headerShown: false }} />
              <Stack.Screen name="library" options={{ title: 'Library', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="routines" options={{ title: 'Routines', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="routine" options={{ title: 'Routine', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="edit-bot" options={{ title: 'Edit Bot', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="bot-model" options={{ title: 'Model', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="bot-skills" options={{ title: 'Skills', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="owner-facts" options={{ title: 'About You', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="agents" options={{ title: 'Claude and Codex', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="owner-rules" options={{ title: 'Rules for Every Bot', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="approval-rules" options={{ title: 'Approval Rules', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="buyer" options={{ title: 'Buyer', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="vault" options={{ title: 'Vault', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="takeover" options={{ title: 'Browser', presentation: 'fullScreenModal', headerShown: false, gestureEnabled: false, contentStyle: { backgroundColor: colors.bg } }} />
              <Stack.Screen name="versions" options={{ title: 'Version history', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="usage" options={{ title: 'Usage and costs', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="routing" options={{ title: 'Routing', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="memory" options={{ title: 'What the bots know', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="memory-page" options={{ title: 'Memory page', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              {/* The bots' own conversation is a page that slides in, like a chat (read-only), not a sheet. */}
              <Stack.Screen name="relay" options={{ title: 'Bot conversation', headerShown: false }} />
              <Stack.Screen name="ask" options={{ headerShown: false, animation: 'none' }} />
              <Stack.Screen name="compose" options={{ headerShown: false, animation: 'none' }} />
              <Stack.Screen name="shortcut-done" options={{ headerShown: false, animation: 'none', presentation: 'transparentModal' }} />
              <Stack.Screen name="open-chat" options={{ headerShown: false, animation: 'none' }} />
              <Stack.Screen name="viewer" options={{ title: 'File', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="share" options={{ title: 'Send to', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="settings" options={{ title: 'Settings', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="new-bot" options={{ title: 'New Bot', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
              <Stack.Screen name="connect-apps" options={{ title: 'Connectors & Plugins', presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: colors.sheet } }} />
            </Stack>
            <ApprovalTray />
            <UpdateBanner />
            <SheetWatch />
          </ThemeProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}
