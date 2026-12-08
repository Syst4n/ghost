/**
 * A round Liquid Glass button that opens a native menu: the button grows into the menu and shrinks
 * back (iOS 26), you can drag across the items, and destructive items are red, as in Apple's apps.
 * The label is exactly `size` points square so it lines up with GlassButton and the pills beside it.
 * GlassMenu.tsx is the look-alike for the web preview.
 */
import { Button, Host, Image, Menu } from '@expo/ui/swift-ui'
import { buttonBorderShape, buttonStyle, controlSize, disabled, frame, glassEffect, labelStyle, menuIndicator, menuStyle } from '@expo/ui/swift-ui/modifiers'
import { isLiquidGlassAvailable } from 'expo-glass-effect'
import { haptic } from '../lib/haptics'
import { size as sizes, useColors } from '../theme'
import type { GlassMenuProps } from './GlassMenu.types'

const glass = isLiquidGlassAvailable()

export function GlassMenu({ icon, label, items, size = sizes.button, plain = false }: GlassMenuProps) {
  const colors = useColors()
  const entries = items.map((it) => (
    <Button key={it.id} label={it.label} systemImage={it.icon} role={it.destructive ? 'destructive' : undefined}
      modifiers={it.disabled ? [disabled(true)] : undefined}
      onPress={() => { haptic('selection'); it.onPress() }} />
  ))
  return (
    // ignoreSafeArea: in the message box it sits right on the keyboard, which pushed SwiftUI's content up.
    <Host style={{ width: size, height: size }} colorScheme={colors.scheme} ignoreSafeArea="all">
      {plain ? (
        <Menu label={<Image systemName={icon} size={Math.round(size * 0.56)} color={colors.text} modifiers={[frame({ width: size, height: size })]} />}
          modifiers={[menuStyle('button'), buttonStyle('plain'), menuIndicator('hidden')]}>
          {entries}
        </Menu>
      ) : glass ? (
        <Menu label={<Image systemName={icon} size={sizes.icon(size)} color={colors.text}
          modifiers={[frame({ width: size, height: size }), glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' })]} />}
          modifiers={[menuStyle('button'), buttonStyle('plain'), menuIndicator('hidden')]}>
          {entries}
        </Menu>
      ) : (
        <Menu label={label} systemImage={icon}
          modifiers={[menuStyle('button'), buttonStyle('bordered'), buttonBorderShape('circle'), controlSize('large'), labelStyle('iconOnly'), menuIndicator('hidden')]}>
          {entries}
        </Menu>
      )}
    </Host>
  )
}
