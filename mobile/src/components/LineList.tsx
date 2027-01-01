/** Short lines you can edit, remove and add, one field for each (same as the PC's LineList). */
import { useRef } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { Icon } from './Icon'
import { haptic } from '../lib/haptics'
import { useColors, themedStyles } from '../theme'

export function LineList({ lines, onChange, label, placeholder, marks = [], mark = '', disabled = false }: {
  lines: string[]; onChange: (lines: string[]) => void; label: string; placeholder: string; marks?: number[]; mark?: string; disabled?: boolean
}) {
  const colors = useColors()
  const s = useStyles()
  // Only a line you just added takes the keyboard.
  const fresh = useRef(-1)
  const add = () => { haptic('selection'); fresh.current = lines.length; onChange([...lines, '']) }
  return (
    <View style={s.card}>
      {lines.map((line, i) => (
        <View key={i} style={s.row}>
          <View style={s.body}>
            <TextInput style={s.field} value={line} editable={!disabled} multiline autoFocus={fresh.current === i} submitBehavior="submit" onSubmitEditing={add} returnKeyType="next"
              onChangeText={(t) => onChange(lines.map((l, k) => (k === i ? t.replace(/\n/g, ' ') : l)))} accessibilityLabel={`${label}, line ${i + 1}`}
              placeholder={placeholder} placeholderTextColor={colors.text4} keyboardAppearance={colors.scheme} scrollEnabled={false} />
            {marks.includes(i) ? <Text style={s.mark}>{mark}</Text> : null}
          </View>
          <Pressable style={s.remove} disabled={disabled} accessibilityRole="button" accessibilityLabel={`Remove line ${i + 1}`} onPress={() => { haptic('selection'); fresh.current = -1; onChange(lines.filter((_, k) => k !== i)) }}>
            <Icon name="xmark" size={13} color={colors.text3} />
          </Pressable>
        </View>
      ))}
      <Pressable style={s.add} disabled={disabled} onPress={add} accessibilityRole="button"><Icon name="plus" size={15} color={colors.text2} /><Text style={s.addText}>Add a line</Text></Pressable>
    </View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  card: { backgroundColor: colors.group, borderRadius: 24, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'flex-start', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.groupLine, paddingLeft: 18 },
  body: { flex: 1, paddingVertical: 4 },
  field: { color: colors.text, fontSize: 16, lineHeight: 22, paddingTop: 8, paddingBottom: 8, minHeight: 40 },
  mark: { color: colors.warn, fontSize: 13, marginTop: -4, paddingBottom: 6 },
  remove: { width: 46, height: 48, alignItems: 'center', justifyContent: 'center' },
  add: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 18 },
  addText: { color: colors.text2, fontSize: 16 },
}))
