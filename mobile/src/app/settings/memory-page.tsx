/** One memory page, editable (Owner, 24 Nov): fix or delete a line, or delete the whole page. What you delete here is
 *  gone for every bot. The index is Ghost Bot's map of the pages and only shows here. */
import { useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { hub } from '../../lib/hub'
import { haptic } from '../../lib/haptics'
import { Sheet, SheetAction } from '../../components/SheetHeader'
import { useColors, themedStyles } from '../../theme'

export default function MemoryPage() {
  const colors = useColors()
  const s = useStyles()
  const { name, title } = useLocalSearchParams<{ name: string; title?: string }>()
  const [text, setText] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const [readOnly, setReadOnly] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    hub.rest<{ text: string; readOnly?: boolean }>(`/api/knowledge/page?name=${encodeURIComponent(name)}`)
      .then((r) => { setText(r.text); setSaved(r.text); setReadOnly(!!r.readOnly) })
      .catch((e) => { setError((e as Error).message); setText('') })
  }, [name])
  const save = async () => {
    if (text === null) return
    setBusy(true)
    setError('')
    try {
      await hub.rest('/api/knowledge/page', { name, text })
      haptic('success')
      router.back()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const remove = () => Alert.alert(`Delete ${title || name}?`, 'Every line on this page is removed from the bots’ memory.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => {
      hub.rest('/api/knowledge/page', { name, delete: true })
        .then(() => { haptic('success'); router.back() })
        .catch((e: Error) => setError(e.message))
    } },
  ])
  return (
    <Sheet title={title || name} right={readOnly ? undefined : <SheetAction label="Save" onPress={() => void save()} busy={busy} disabled={text === null || text === saved} />}>
      <Text style={s.hint}>{readOnly
        ? 'Ghost Bot’s map of the pages. It updates by itself when a page changes, and bots read it to find the right page.'
        : 'Edit or delete any line. Deleted lines are gone for every bot, so a wrong detail never comes back.'}</Text>
      {text === null ? <ActivityIndicator color={colors.text3} /> : (
        <TextInput style={s.field} value={text} onChangeText={setText} multiline editable={!readOnly} keyboardAppearance={colors.scheme} scrollEnabled={false} />
      )}
      {!!error && <Text style={s.error}>{error}</Text>}
      {!readOnly && text !== null && (
        <Pressable onPress={() => { haptic('selection'); remove() }} style={({ pressed }) => [s.delete, pressed && { opacity: 0.6 }]} accessibilityRole="button">
          <Text style={s.deleteText}>Delete Page</Text>
        </Pressable>
      )}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  hint: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 4 },
  field: { minHeight: 260, backgroundColor: colors.group, borderRadius: 20, padding: 16, paddingTop: 16, color: colors.text, fontSize: 15, lineHeight: 21, textAlignVertical: 'top' },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center' },
  delete: { alignSelf: 'center', paddingVertical: 12, paddingHorizontal: 24, borderRadius: 22, backgroundColor: colors.group, marginTop: 4 },
  deleteText: { color: colors.danger, fontSize: 16, fontWeight: '600' },
}))
