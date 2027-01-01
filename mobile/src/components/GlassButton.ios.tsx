/**
 * Round glass buttons on the iPhone: a SwiftUI button whose label is exactly `size` points square with
 * Liquid Glass behind it (iOS 26), so every button lines up to the same grid as the RN glass views
 * around it. Before iOS 26 it falls back to the system bordered circle.
 * GlassButton.tsx is the look-alike for the web preview.
 */
import { Button, Host, Image, Text as SwiftText } from '@expo/ui/swift-ui'
import { buttonBorderShape, buttonStyle, controlSize, font, frame, glassEffect, labelStyle } from '@expo/ui/swift-ui/modifiers'
import { isLiquidGlassAvailable } from 'expo-glass-effect'
import { trace } from '../lib/chatTrace'
import { haptic } from '../lib/haptics'
import { size as sizes, useColors } from '../theme'
import type { GlassButtonProps } from './GlassButton.types'

const glass = isLiquidGlassAvailable()

export function GlassButton({ onPress, label, size = sizes.button, icon, text }: GlassButtonProps) {
  const colors = useColors()
  const press = () => {
    trace('press', undefined, undefined, undefined, icon ?? 'text')
    haptic('selection')
    onPress()
  }
  const box = frame({ width: size, height: size })
  if (!glass) {
    const shape = [buttonStyle('bordered'), buttonBorderShape('circle'), controlSize('large')]
    return (
      <Host style={{ width: size, height: size }} colorScheme={colors.scheme}>
        {icon ? <Button onPress={press} systemImage={icon} label={label} modifiers={[...shape, labelStyle('iconOnly')]} />
          : <Button onPress={press} modifiers={shape}><SwiftText modifiers={[font({ size: 15, weight: 'semibold' })]}>{text}</SwiftText></Button>}
      </Host>
    )
  }
  const lens = glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' })
  return (
    <Host style={{ width: size, height: size }} colorScheme={colors.scheme}>
      <Button onPress={press} modifiers={[buttonStyle('plain')]}>
        {icon ? <Image systemName={icon} size={sizes.icon(size)} color={colors.text} modifiers={[box, lens]} />
          : <SwiftText modifiers={[font({ size: 15, weight: 'semibold' }), box, lens]}>{text}</SwiftText>}
      </Button>
    </Host>
  )
}
