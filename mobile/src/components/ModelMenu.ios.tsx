/**
 * The composer's model button opens a native menu (Liquid Glass on iOS 26, it grows out of the button):
 * recent models first, then each signed-in source as a submenu, then the full Model page (Owner, 8 Dec 2026).
 * The button keeps its look: a round cpu button, or a pill with the model's name when files are in the box.
 * ModelMenu.tsx is the look-alike for the web preview.
 */
import { Button, Divider, HStack, Host, Image, Menu, ProgressView, Section, Text as SwiftText } from '@expo/ui/swift-ui'
import { buttonStyle, controlSize, font, foregroundStyle, frame, lineLimit, menuIndicator, menuStyle, padding } from '@expo/ui/swift-ui/modifiers'
import { haptic } from '../lib/haptics'
import { size as sizes, useColors } from '../theme'
import type { ModelChoice, ModelMenuProps } from './ModelMenu.types'

export function ModelMenu({ tall, name, switching, recent, groups, onPick, onMore }: ModelMenuProps) {
  const colors = useColors()
  const item = (c: ModelChoice, key: string) => (
    <Button key={key} label={c.label} systemImage={c.current ? 'checkmark' : undefined}
      onPress={() => { haptic('selection'); if (!c.current) onPick(c) }} />
  )
  const icon = switching
    ? <ProgressView modifiers={[controlSize('small')]} />
    : <Image systemName="cpu" size={16} color={colors.composerIcon} />
  const label = tall ? (
    <HStack spacing={6} modifiers={[padding({ horizontal: 12 }), frame({ maxWidth: 170 }), frame({ height: sizes.inner })]}>
      {icon}
      <SwiftText modifiers={[font({ size: 14 }), foregroundStyle(colors.text2), lineLimit(1)]}>{name}</SwiftText>
    </HStack>
  ) : (
    <HStack modifiers={[frame({ width: sizes.inner, height: sizes.inner })]}>{icon}</HStack>
  )
  return (
    // ignoreSafeArea: the button sits right on the keyboard, and SwiftUI moved it up out of the keyboard's area
    // (it rose and lost its shape while typing: Owner, 8 Dec 2026).
    <Host matchContents ignoreSafeArea="all" colorScheme={colors.scheme} alignment="trailing" style={tall ? { height: sizes.inner, marginLeft: 8 } : { width: sizes.inner, height: sizes.inner, marginLeft: 8 }}>
      <Menu label={label} modifiers={[menuStyle('button'), buttonStyle('plain'), menuIndicator('hidden')]}>
        {recent.length ? <Section title="Recent">{recent.map((c) => item(c, `r-${c.provider}/${c.model}`))}</Section> : null}
        {groups.map((g) => (
          <Menu key={g.title} label={g.title} systemImage="square.stack.3d.up">
            {g.items.map((c) => item(c, `${c.provider}/${c.model}`))}
          </Menu>
        ))}
        <Divider />
        <Button label="All models and thinking…" systemImage="slider.horizontal.3" onPress={() => { haptic('selection'); onMore() }} />
      </Menu>
    </Host>
  )
}
