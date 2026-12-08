/** Grouped cards like ChatGPT's iPhone Settings (Owner, 8 Dec 2026): rounded #212121 cards on black, rows with a
 *  coloured icon, a title, an optional second line, a value on the right and a chevron when the row opens something. */
import type { ReactNode } from 'react'
import type { SFSymbol } from 'expo-symbols'
import { StyleSheet, Text, View } from 'react-native'
import { PressScale } from './Motion'
import { Icon } from './Icon'
import { haptic } from '../lib/haptics'
import { font, useColors, themedStyles } from '../theme'


/** `icons`: the rows have icons, so the lines between them start at the text, as on iOS. */
export function Card({ children, icons }: { children: ReactNode; icons?: boolean }) {
  const s = useStyles()
  const rows = (Array.isArray(children) ? children : [children]).flat().filter(Boolean)
  return (
    <View style={s.card}>
      {rows.map((row, i) => <View key={i}>{i ? <View style={[s.line, icons && s.lineIcons]} /> : null}{row}</View>)}
    </View>
  )
}

export function Label({ children }: { children: string }) {
  const s = useStyles()
  return <Text style={s.label}>{children}</Text>
}

type RowProps = {
  title: string
  /** An SF Symbol drawn in its own colour on the left, so the lists don't read as plain text. */
  icon?: SFSymbol
  iconColor?: string
  subtitle?: string
  value?: string
  valueColor?: string
  left?: ReactNode
  right?: ReactNode
  danger?: boolean
  chevron?: boolean
  onPress?: () => void
}

export function Row({ title, icon, iconColor, subtitle, value, valueColor, left, right, danger, chevron = true, onPress }: RowProps) {
  const colors = useColors()
  const s = useStyles()
  const body = (
    <>
      {left}
      {icon ? <View style={s.icon}><Icon name={icon} size={20} color={danger ? colors.danger : iconColor ?? colors.text} /></View> : null}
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
  card: { backgroundColor: colors.group, borderRadius: 24, overflow: 'hidden' },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: colors.groupLine, marginLeft: 18 },
  lineIcons: { marginLeft: 58 },
  // A section title with room under it, so it never sits on the card (Owner's New Bot screenshot, 8 Dec 2026).
  label: { color: colors.label, fontFamily: font.semibold, fontSize: 15.5, fontWeight: '600', marginTop: 16, marginBottom: 6, marginLeft: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 13, minHeight: 56 },
  icon: { width: 26, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, gap: 3 },
  title: { color: colors.text, fontFamily: font.text, fontSize: 16.5 },
  subtitle: { color: colors.text3, fontFamily: font.text, fontSize: 13.5, lineHeight: 18 },
  value: { color: colors.text3, fontFamily: font.text, fontSize: 16.5, maxWidth: 180 },
}))
