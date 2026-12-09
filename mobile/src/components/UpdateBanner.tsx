/** "New update available" like Grok Bot: a card pops up when the PC has a newer version; Update downloads it and
 *  restarts the app. Later closes the card and leaves a small pill at the top (and the row in Settings).
 *  It names the version, and says so when Send to iPhone was tapped on the PC (feat/update-flow, 8 Dec 2026). */
import { useEffect } from 'react'
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useUpdates, watchUpdates } from '../lib/updates'
import { haptic } from '../lib/haptics'
import { Icon } from './Icon'
import { useColors, themedStyles } from '../theme'

export function UpdateBanner() {
  const colors = useColors()
  const s = useStyles()
  const state = useUpdates((s) => s.state)
  const notes = useUpdates((s) => s.notes)
  const version = useUpdates((s) => s.version)
  const fromPc = useUpdates((s) => s.fromPc)
  const error = useUpdates((s) => s.error)
  const dismissed = useUpdates((s) => s.dismissed)
  const install = useUpdates((s) => s.install)
  const dismiss = useUpdates((s) => s.dismiss)
  const insets = useSafeAreaInsets()

  useEffect(() => watchUpdates(), [])

  const busy = state === 'downloading' || state === 'ready'
  const open = !dismissed && (state === 'available' || busy || (state === 'error' && !!error))
  const update = () => { haptic('selection'); void install() }

  return (
    <>
      <Modal visible={open} transparent animationType="fade" statusBarTranslucent onRequestClose={dismiss}>
        <View style={s.scrim}>
          <View style={s.card} accessibilityViewIsModal>
            <View style={s.badge}><Icon name="arrow.down.circle.fill" size={30} color={colors.text} /></View>
            <Text style={s.title}>{state === 'error' ? 'Update didn’t finish'
              : !version ? 'New update available' : fromPc ? `Your PC sent version ${version}` : `Version ${version} is available`}</Text>
            <Text style={s.body}>
              {state === 'error'
                ? `Check Tailscale is on and try again.${error ? `\n\n${error.slice(0, 200)}` : ''}`
                : busy ? `Downloading ${version ? `version ${version}` : 'the update'}. Ghost Bot will restart.` : 'Tap Update to install it.'}
            </Text>
            {notes.length && state !== 'error' ? (
              <View style={s.notes}>
                {notes.map((n, i) => <Text key={i} style={s.note} numberOfLines={2}>• {n}</Text>)}
              </View>
            ) : null}
            <Pressable style={({ pressed }) => [s.primary, pressed && s.pressed, busy && s.disabled]} onPress={update} disabled={busy}
              accessibilityRole="button" accessibilityLabel="Update">
              {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={s.primaryText}>{state === 'error' ? 'Try again' : 'Update'}</Text>}
            </Pressable>
            {!busy && (
              <Pressable style={({ pressed }) => [s.secondary, pressed && s.pressed]} onPress={dismiss} accessibilityRole="button">
                <Text style={s.secondaryText}>Later</Text>
              </Pressable>
            )}
          </View>
        </View>
      </Modal>
      {dismissed && state === 'available' ? (
        <View pointerEvents="box-none" style={[s.wrap, { top: insets.top + 6 }]}>
          <Pressable style={s.pill} onPress={update} accessibilityRole="button" accessibilityLabel={`${version ? `Version ${version}` : 'Update'} available. Update now`}>
            <View style={s.dot} />
            <Text style={s.pillText}>{version ? `Version ${version}` : 'Update available'}</Text>
            <Text style={s.pillAction}>Update</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 28 },
  card: { width: '100%', maxWidth: 360, backgroundColor: colors.surface, borderRadius: 28, paddingHorizontal: 22, paddingTop: 26, paddingBottom: 14,
    alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassLine },
  badge: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  title: { color: colors.text, fontSize: 19, fontWeight: '600', textAlign: 'center' },
  body: { color: colors.text2, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 8 },
  notes: { alignSelf: 'stretch', marginTop: 14, gap: 4, backgroundColor: colors.group, borderRadius: 14, padding: 12 },
  note: { color: colors.text2, fontSize: 13.5, lineHeight: 19 },
  primary: { alignSelf: 'stretch', height: 50, borderRadius: 25, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center', marginTop: 20 },
  primaryText: { color: colors.onPrimary, fontSize: 16, fontWeight: '600' },
  secondary: { alignSelf: 'stretch', height: 44, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  secondaryText: { color: colors.text3, fontSize: 15 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.8 },
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 50 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, height: 38, borderRadius: 19,
    backgroundColor: colors.control, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassLine },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.actionBlue },
  pillText: { color: colors.text, fontSize: 14.5 },
  pillAction: { color: '#0a84ff', fontSize: 14.5, fontWeight: '600' },
}))
