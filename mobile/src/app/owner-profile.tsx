/** Your own profile for the bots: pasted once (ChatGPT's memory, a note), saved on the PC as the shared knowledge
 *  page profile.md, read by every bot. Same as Settings > Profile > Your profile on the PC. */
import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TextInput } from 'react-native'
import { router } from 'expo-router'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { Sheet, SheetAction } from '../components/SheetHeader'
import { useColors, themedStyles } from '../theme'

export default function OwnerProfile() {
  const colors = useColors()
  const s = useStyles()
  const [text, setText] = useState<string | null>(null)
  const [max, setMax] = useState(40000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    hub.rest<{ text: string; max?: number }>('/api/owner-profile')
      .then((r) => { setText(r.text ?? ''); if (r.max) setMax(r.max) })
      .catch((e) => { setError((e as Error).message); setText('') })
  }, [])
  const save = async () => {
    if (text === null) return
    setBusy(true)
    setError('')
    try {
      await hub.rest('/api/owner-profile', { text })
      haptic('success')
      router.back()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Sheet title="Your Profile" right={<SheetAction label="Save" onPress={() => void save()} busy={busy} disabled={text === null} />}>
      <Text style={s.hint}>Paste a profile about yourself, for example the one ChatGPT made for you: who you are, how you like to be spoken to, your projects and the routines your bots should follow. It stays on your PC and every bot reads it.</Text>
      {text === null ? <ActivityIndicator color={colors.text3} /> : (
        <TextInput style={s.field} value={text} onChangeText={setText} multiline maxLength={max} keyboardAppearance={colors.scheme}
          placeholder={'About me\n- Call me …\n\nHow to talk to me\n- Lead with the answer …'} placeholderTextColor={colors.text4} />
      )}
      {text !== null && <Text style={s.count}>{text.length.toLocaleString()} / {max.toLocaleString()} characters</Text>}
      {!!error && <Text style={s.error}>{error}</Text>}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  hint: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 4 },
  field: { minHeight: 360, backgroundColor: colors.group, borderRadius: 20, padding: 16, paddingTop: 16, color: colors.text, fontSize: 15, lineHeight: 21, textAlignVertical: 'top' },
  count: { color: colors.text4, fontSize: 12, marginHorizontal: 4 },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center' },
}))
