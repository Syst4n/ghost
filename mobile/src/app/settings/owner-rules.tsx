/** Owner's rules for every bot: one per line. Saving writes them into each bot's notes on the PC right away. */
import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TextInput } from 'react-native'
import { router } from 'expo-router'
import { hub } from '../../lib/hub'
import { haptic } from '../../lib/haptics'
import { Sheet, SheetAction } from '../../components/SheetHeader'
import { useColors, themedStyles } from '../../theme'

export default function OwnerRules() {
  const colors = useColors()
  const s = useStyles()
  const [text, setText] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    hub.rest<{ rules: string[] }>('/api/owner-rules').then((r) => setText((r.rules ?? []).join('\n'))).catch((e) => { setError((e as Error).message); setText('') })
  }, [])
  const save = async () => {
    if (text === null) return
    setBusy(true)
    setError('')
    try {
      await hub.rest('/api/owner-rules', { rules: text.split('\n').map((l) => l.replace(/^[-•]\s*/, '').trim()).filter(Boolean) })
      haptic('success')
      router.back()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Sheet title="Rules for Every Bot" right={<SheetAction label="Save" onPress={() => void save()} busy={busy} disabled={text === null} />}>
      <Text style={s.hint}>How the bots should behave, one rule per line: language, tone, times, what to avoid. Facts about you go in About You.</Text>
      {text === null ? <ActivityIndicator color={colors.text3} /> : (
        <TextInput style={s.field} value={text} onChangeText={setText} multiline keyboardAppearance={colors.scheme}
          placeholder={'Keep answers short.\nDon’t remind me about work after 10 pm.'} placeholderTextColor={colors.text4} />
      )}
      {!!error && <Text style={s.error}>{error}</Text>}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  hint: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 4 },
  field: { minHeight: 260, backgroundColor: colors.group, borderRadius: 20, padding: 16, paddingTop: 16, color: colors.text, fontSize: 16, lineHeight: 22, textAlignVertical: 'top' },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center' },
}))
