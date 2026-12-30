/** About you: your own words and the facts your bots saved, in one box (see app/src/lib/ownerAbout.ts). Every bot
 *  reads it. Same as Settings > You > About you on the PC. */
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native'
import { router } from 'expo-router'
import { loadAbout, saveAbout, type OwnerAbout } from '@shared/lib/ownerAbout'
import { hub } from '../../lib/hub'
import { haptic } from '../../lib/haptics'
import { Sheet, SheetAction } from '../../components/SheetHeader'
import { PressScale } from '../../components/Motion'
import { useColors, themedStyles } from '../../theme'

const rest = <T,>(path: string, body?: unknown) => hub.rest<T>(path, body)

export default function AboutYou() {
  const colors = useColors()
  const s = useStyles()
  const [about, setAbout] = useState<OwnerAbout | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Nothing is editable until both halves are read: saving an empty box after a failed read erased the profile.
  const load = useCallback(() => {
    setError('')
    loadAbout(rest).then((a) => { setAbout(a); setText(a.text) }, (e: Error) => setError(e.message))
  }, [])
  useEffect(load, [load])
  const save = async () => {
    if (!about) return
    setBusy(true)
    setError('')
    try {
      await saveAbout(rest, text, about.facts)
      haptic('success')
      router.back()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Sheet title="About You" right={<SheetAction label="Save" onPress={() => void save()} busy={busy} disabled={!about} />}>
      <Text style={s.hint}>Who you are, your work, your family, how you like to be spoken to, your projects and routines. You can paste a profile another assistant made for you. Every bot reads it, and a bot can add a line when you tell it about yourself.</Text>
      {about ? (
        <>
          <TextInput style={s.field} value={text} onChangeText={setText} multiline maxLength={Math.max(about.max, about.text.length)} keyboardAppearance={colors.scheme}
            placeholder={'I work from home.\nI have a dog called Milo.\nLead with the answer.'} placeholderTextColor={colors.text4} />
          <Text style={s.count}>{text.length.toLocaleString()} / {about.max.toLocaleString()} characters</Text>
        </>
      ) : error ? null : <ActivityIndicator color={colors.text3} />}
      {!!error && (
        <View style={s.failed}>
          <Text style={s.error}>{error}</Text>
          {!about && (
            <PressScale onPress={() => { haptic('selection'); load() }} style={s.retry} accessibilityRole="button" accessibilityLabel="Try again">
              <Text style={s.retryText}>Try again</Text>
            </PressScale>
          )}
        </View>
      )}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  hint: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 4 },
  field: { minHeight: 360, backgroundColor: colors.group, borderRadius: 20, padding: 16, paddingTop: 16, color: colors.text, fontSize: 15, lineHeight: 21, textAlignVertical: 'top' },
  count: { color: colors.text4, fontSize: 12, marginHorizontal: 4 },
  failed: { alignItems: 'center', gap: 12 },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center' },
  retry: { height: 34, paddingHorizontal: 18, borderRadius: 17, backgroundColor: colors.controlStrong, alignItems: 'center', justifyContent: 'center' },
  retryText: { color: colors.text, fontSize: 14.5, fontWeight: '600' },
}))
