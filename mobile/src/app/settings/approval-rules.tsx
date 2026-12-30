/** Owner's approval rules for every bot: "Ask first" and "Allow without asking", one rule per line.
 *  The PC's action guard checks them on every action; a rule matches when the action contains all of its words. */
import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TextInput } from 'react-native'
import { router } from 'expo-router'
import { hub } from '../../lib/hub'
import { haptic } from '../../lib/haptics'
import { Sheet, SheetAction } from '../../components/SheetHeader'
import { useColors, themedStyles } from '../../theme'

const lines = (text: string) => text.split('\n').map((l) => l.replace(/^[-•]\s*/, '').trim()).filter(Boolean)

export default function ApprovalRules() {
  const colors = useColors()
  const s = useStyles()
  const [ask, setAsk] = useState<string | null>(null)
  const [allow, setAllow] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const load = (kind: 'ask' | 'allow', set: (v: string) => void) =>
      hub.rest<{ rules: string[] }>(`/api/approval-rules?kind=${kind}`).then((r) => set((r.rules ?? []).join('\n')))
    Promise.all([load('ask', setAsk), load('allow', setAllow)]).catch((e) => { setError((e as Error).message); setAsk(''); setAllow('') })
  }, [])
  const save = async () => {
    if (ask === null || allow === null) return
    setBusy(true)
    setError('')
    try {
      await hub.rest('/api/approval-rules?kind=ask', { rules: lines(ask) })
      await hub.rest('/api/approval-rules?kind=allow', { rules: lines(allow) })
      haptic('success')
      router.back()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Sheet title="Approval Rules" right={<SheetAction label="Save" onPress={() => void save()} busy={busy} disabled={ask === null} />}>
      {ask === null ? <ActivityIndicator color={colors.text3} /> : (
        <>
          <Text style={s.label}>Ask first</Text>
          <Text style={s.hint}>Any action that contains all the words of a line waits for your OK. One rule per line, up to 20.</Text>
          <TextInput style={s.field} value={ask} onChangeText={setAsk} multiline keyboardAppearance={colors.scheme}
            placeholder={'send email\ngit push\ndelete file'} placeholderTextColor={colors.text4} />
          <Text style={s.label}>Allow without asking</Text>
          <Text style={s.hint}>A send, purchase or delete that contains all the words of a line runs without a card. Ask first wins, and changes to bots always ask.</Text>
          <TextInput style={s.field} value={allow ?? ''} onChangeText={setAllow} multiline keyboardAppearance={colors.scheme}
            placeholder={'send message discord'} placeholderTextColor={colors.text4} />
        </>
      )}
      {!!error && <Text style={s.error}>{error}</Text>}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  label: { color: colors.text, fontSize: 16, fontWeight: '600', marginHorizontal: 4, marginTop: 6 },
  hint: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 4 },
  field: { minHeight: 150, backgroundColor: colors.group, borderRadius: 20, padding: 16, paddingTop: 16, color: colors.text, fontSize: 16, lineHeight: 22, textAlignVertical: 'top' },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center' },
}))
