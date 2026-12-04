/** Grouped cards like Grok Bot's Settings: rounded dark cards of rows with a title, an optional
 *  second line, a value on the right and a chevron when the row opens something. */
import type { ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { PressScale } from './Motion'
import { Icon } from './Icon'
import { haptic } from '../lib/haptics'
import { font, useColors, themedStyles } from '../theme'


export function Card({ children }: { children: ReactNode }) {
  const s = useStyles()
  const rows = (Array.isArray(children) ? children : [children]).flat().filter(Boolean)
  return (
    <View style={s.card}>
      {rows.map((row, i) => <View key={i}>{i ? <View style={s.line} /> : null}{row}</View>)}
    </View>
  )
}

export function Label({ children }: { children: string }) {
  const s = useStyles()
  return <Text style={s.label}>{children}</Text>
}

type RowProps = {
  title: string
  subtitle?: string
  value?: string
  valueColor?: string
  left?: ReactNode
  right?: ReactNode
  danger?: boolean
  chevron?: boolean
  onPress?: () => void
}

export function Row({ title, subtitle, value, valueColor, left, right, danger, chevron = true, onPress }: RowProps) {
  const colors = useColors()
  const s = useStyles()
  const body = (
    <>
      {left}
      <View style={s.body}>
        <Text style={[s.title, danger && { color: colors.danger }]} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={s.subtitle} numberOfLines={2}>{subtitle}</Text> : null}
      </View>
      {value ? <Text style={[s.value, valueColor ? { color: valueColor } : null]} numberOfLines={1}>{value}</Text> : null}
      {right}
      {onPress && chevron ? <Icon name="chevron.right" size={13} color={colors.text4} /> : null}
    </>
  )
  if (!onPress) return <View style={s.row}>{body}</View>
  return (
    <PressScale scaleTo={0.985} style={s.row} accessibilityRole="button" accessibilityLabel={title}
      onPress={() => { haptic('selection'); onPress() }}>
      {body}
    </PressScale>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  card: { backgroundColor: colors.group, borderRadius: 22, overflow: 'hidden' },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: colors.groupLine, marginLeft: 16 },
  label: { color: colors.text4, fontFamily: font.text, fontSize: 14, marginTop: 14, marginBottom: -2, marginLeft: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 54 },
  body: { flex: 1, gap: 3 },
  title: { color: colors.text, fontFamily: font.text, fontSize: 16.5 },
  subtitle: { color: colors.text3, fontFamily: font.text, fontSize: 13.5, lineHeight: 18 },
  value: { color: colors.text3, fontFamily: font.text, fontSize: 16.5, maxWidth: 180 },
}))
