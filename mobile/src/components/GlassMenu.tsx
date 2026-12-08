/** Web preview of GlassMenu: a glass circle that opens a small glass menu under it. */
import { useRef, useState } from 'react'
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions, type HostInstance } from 'react-native'
import Animated, { FadeOut, ZoomIn } from 'react-native-reanimated'
import { haptic } from '../lib/haptics'
import { size as sizes, useColors, themedStyles } from '../theme'
import { Glass } from './Glass'
import { Icon } from './Icon'
import type { GlassMenuProps } from './GlassMenu.types'

export function GlassMenu({ icon, label, items, size = sizes.button, plain = false }: GlassMenuProps) {
  const colors = useColors()
  const s = useStyles()
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState({ x: 0, y: 0, w: 0, h: 0 })
  const anchor = useRef<HostInstance>(null)
  const screen = useWindowDimensions()
  return (
    <>
      <Pressable ref={anchor} accessibilityRole="button" accessibilityLabel={label}
        onPress={() => { haptic('selection'); anchor.current?.measureInWindow((x, y, w, h) => { setAt({ x, y, w, h }); setOpen(true) }) }}>
        {plain ? (
          <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={icon} size={Math.round(size * 0.56)} />
          </View>
        ) : (
          <Glass interactive style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={icon} size={sizes.icon(size)} />
          </Glass>
        )}
      </Pressable>
      <Modal transparent visible={open} onRequestClose={() => setOpen(false)} animationType="none">
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} accessibilityLabel="Close menu" />
        <Animated.View entering={ZoomIn.duration(160)} exiting={FadeOut.duration(120)}
          style={[s.menu, at.y > screen.height / 2 ? { bottom: screen.height - at.y + 8 } : { top: at.y + at.h + 8 }, at.x > screen.width / 2 ? { right: 16 } : { left: at.x }]}>
          <Glass style={s.glass}>
            {items.map((it) => (
              <Pressable key={it.id} disabled={it.disabled} style={({ pressed }) => [s.item, pressed && s.pressed, it.disabled && { opacity: 0.4 }]}
                accessibilityRole="menuitem" accessibilityLabel={it.label}
                onPress={() => { setOpen(false); it.onPress() }}>
                <Icon name={it.icon} size={17} color={it.destructive ? colors.danger : colors.text} />
                <Text style={[s.text, it.destructive && { color: colors.danger }]}>{it.label}</Text>
              </Pressable>
            ))}
          </Glass>
        </Animated.View>
      </Modal>
    </>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  menu: { position: 'absolute', minWidth: 230 },
  glass: { borderRadius: 24, paddingVertical: 6 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, height: 46 },
  pressed: { backgroundColor: colors.pressed },
  text: { color: colors.text, fontSize: 17 },
}))
