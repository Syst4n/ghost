/** Liquid Glass on iOS 26, a dark system blur on older iOS, and a translucent fill in the web preview. */
import type { ReactNode } from 'react'
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { BlurView } from 'expo-blur'
import { GlassContainer, GlassView, isLiquidGlassAvailable } from 'expo-glass-effect'
import { Pressable } from 'react-native'
import type { SFSymbol } from 'expo-symbols'
import { Icon } from './Icon'
import { haptic } from '../lib/haptics'
import { size as sizes, useColors, themedStyles } from '../theme'

const liquid = Platform.OS === 'ios' && isLiquidGlassAvailable()

export function Glass({ style, children, interactive = false }: { style?: StyleProp<ViewStyle>; children?: ReactNode; interactive?: boolean }) {
  const colors = useColors()
  const s = useStyles()
  if (liquid) return <GlassView style={style} glassEffectStyle="regular" colorScheme={colors.scheme} isInteractive={interactive}>{children}</GlassView>
  if (Platform.OS === 'ios') return <BlurView style={[style, s.clip]} tint={colors.scheme === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'} intensity={80}>{children}</BlurView>
  return <View style={[style, s.clip, s.web]}>{children}</View>
}

/** Groups glass shapes so iOS 26 can blend them: a button that appears next to the search pill
 *  grows out of it and melts back in when it goes. Elsewhere it is a plain row. */
export function GlassGroup({ style, children, spacing = 14 }: { style?: StyleProp<ViewStyle>; children?: ReactNode; spacing?: number }) {
  if (liquid) return <GlassContainer spacing={spacing} style={style}>{children}</GlassContainer>
  return <View style={style}>{children}</View>
}

/** A round Liquid Glass button made of a glass view (so it can blend inside a GlassGroup). */
export function GlassCircle({ icon, label, onPress, size = sizes.dock }: { icon: SFSymbol; label: string; onPress: () => void; size?: number }) {
  const colors = useColors()
  return (
    <Pressable onPress={() => { haptic('selection'); onPress() }} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}>
      <Glass interactive style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={sizes.icon(size)} color={colors.text} />
      </Glass>
    </Pressable>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  clip: { overflow: 'hidden' },
  web: { backgroundColor: colors.glass, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassLine },
}))
