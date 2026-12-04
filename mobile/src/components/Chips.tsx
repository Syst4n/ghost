/** A row of filter chips (All, Messages, Bots…) that scrolls sideways, as on Grok Bot. */
import { ScrollView, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native'
import { PressScale } from './Motion'
import { haptic } from '../lib/haptics'
import { themedStyles } from '../theme'

export function Chips<T extends string>({ items, value, onChange, style }: {
  items: { id: T; label: string }[]
  value: T
  onChange: (id: T) => void
  style?: StyleProp<ViewStyle>
}) {
  const s = useStyles()
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[s.chips, style]} contentContainerStyle={s.inner} keyboardShouldPersistTaps="handled">
      {items.map((f) => (
        <PressScale key={f.id} onPress={() => { haptic('selection'); onChange(f.id) }} style={[s.chip, value === f.id && s.on]}
          accessibilityRole="button" accessibilityState={{ selected: value === f.id }}>
          <Text style={[s.text, value === f.id && s.textOn]}>{f.label}</Text>
        </PressScale>
      ))}
    </ScrollView>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  chips: { flexGrow: 0 },
  inner: { gap: 8, paddingHorizontal: 16, paddingBottom: 10 },
  chip: { paddingHorizontal: 16, height: 36, borderRadius: 18, backgroundColor: colors.surface, justifyContent: 'center' },
  on: { backgroundColor: colors.text },
  text: { color: colors.text, fontSize: 15, fontWeight: '500' },
  textOn: { color: colors.onPrimary },
}))
