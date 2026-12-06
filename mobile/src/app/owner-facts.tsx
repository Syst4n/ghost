/** What every bot knows about Owner: one fact per line. Bots add to it when he tells them about himself; he edits it here. */
import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TextInput } from 'react-native'
import { router } from 'expo-router'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { Sheet, SheetAction } from '../components/SheetHeader'
import { useColors, themedStyles } from '../theme'

export default function OwnerFacts() {
  const colors = useColors()
  const s = useStyles()
  const [text, setText] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    hub.rest<{ facts: string[] }>('/api/owner-facts').then((r) => setText((r.facts ?? []).join('\n'))).catch((e) => { setError((e as Error).message); setText('') })
  }, [])
  const save = async () => {
    if (text === null) return
    setBusy(true)
    setError('')
    try {
      await hub.rest('/api/owner-facts', { facts: text.split('\n').map((l) => l.replace(/^[-•]\s*/, '').trim()).filter(Boolean) })
      haptic('success')
      router.back()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Sheet title="About You" right={<SheetAction label="Save" onPress={() => void save()} busy={busy} disabled={text === null} />}>
      <Text style={s.hint}>Facts about you, one per line: who you are, your work, your family, your things. Every bot knows them, and a bot can add one when you tell it about yourself.</Text>
      {text === null ? <ActivityIndicator color={colors.text3} /> : (
        <TextInput style={s.field} value={text} onChangeText={setText} multiline keyboardAppearance={colors.scheme}
          placeholder={'I work from home.\nI have a dog called Milo.'} placeholderTextColor={colors.text4} />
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
