/** Look-alike of the iPhone's glass buttons for the web preview (GlassButton.ios.tsx is the real one). */
import { Pressable, StyleSheet, Text } from 'react-native'
import { haptic } from '../lib/haptics'
import { size as sizes, useColors, themedStyles } from '../theme'
import { Icon } from './Icon'
import type { GlassButtonProps } from './GlassButton.types'

export function GlassButton({ onPress, label, size = sizes.button, icon, text }: GlassButtonProps) {
  const colors = useColors()
  const s = useStyles()
  return (
    <Pressable onPress={() => { haptic('selection'); onPress() }} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [s.web, { width: size, height: size, borderRadius: size / 2 }, pressed && { transform: [{ scale: 0.94 }] }]}>
      {icon ? <Icon name={icon} size={sizes.icon(size)} color={colors.text} /> : <Text style={s.text}>{text}</Text>}
    </Pressable>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  web: {
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.glass,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassLine,
  },
  text: { color: colors.text2, fontSize: 15, fontWeight: '600' },
}))
