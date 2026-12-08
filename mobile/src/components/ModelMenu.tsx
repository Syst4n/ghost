/** Web preview of ModelMenu: the same button, opening a small glass menu above it. */
import { useRef, useState } from 'react'
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type HostInstance } from 'react-native'
import Animated, { FadeOut, ZoomIn } from 'react-native-reanimated'
import { haptic } from '../lib/haptics'
import { font, size as sizes, useColors, themedStyles } from '../theme'
import { Glass } from './Glass'
import { Icon } from './Icon'
import type { ModelChoice, ModelMenuProps } from './ModelMenu.types'

export function ModelMenu({ tall, name, switching, recent, groups, onPick, onMore }: ModelMenuProps) {
  const colors = useColors()
  const s = useStyles()
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState({ x: 0, y: 0 })
  const [group, setGroup] = useState<string | null>(null)
  const anchor = useRef<HostInstance>(null)
  const screen = useWindowDimensions()
  const choose = (c: ModelChoice) => { setOpen(false); if (!c.current) onPick(c) }
  const row = (c: ModelChoice, key: string) => (
    <Pressable key={key} style={({ pressed }) => [s.item, pressed && s.pressed]} onPress={() => choose(c)} accessibilityRole="menuitem" accessibilityLabel={c.label}>
      <View style={s.check}>{c.current ? <Icon name="checkmark" size={14} color={colors.text} /> : null}</View>
      <Text style={s.text} numberOfLines={1}>{c.label}</Text>
    </Pressable>
  )
  const shown = groups.find((g) => g.title === group)
  return (
    <>
      <Pressable ref={anchor} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Model: ${name}`}
        onPress={() => { haptic('selection'); anchor.current?.measureInWindow((x, y) => { setAt({ x, y }); setGroup(null); setOpen(true) }) }}
        style={({ pressed }) => [tall ? s.pill : s.round, pressed && s.pressedBtn]}>
        {switching ? <ActivityIndicator size="small" color={colors.composerIcon} /> : <Icon name="cpu" size={16} color={colors.composerIcon} />}
        {tall && <Text style={s.name} numberOfLines={1}>{name}</Text>}
      </Pressable>
      <Modal transparent visible={open} onRequestClose={() => setOpen(false)} animationType="none">
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} accessibilityLabel="Close menu" />
        <Animated.View entering={ZoomIn.duration(160)} exiting={FadeOut.duration(120)}
          style={[s.menu, { bottom: screen.height - at.y + 8, right: Math.max(12, screen.width - at.x - 60) }]}>
          <Glass style={s.glass}>
            <ScrollView style={{ maxHeight: screen.height * 0.5 }}>
              {shown ? (
                <>
                  <Pressable style={({ pressed }) => [s.item, pressed && s.pressed]} onPress={() => setGroup(null)}>
                    <View style={s.check}><Icon name="chevron.left" size={14} color={colors.text2} /></View>
                    <Text style={[s.text, s.head]}>{shown.title}</Text>
                  </Pressable>
                  {shown.items.map((c) => row(c, `${c.provider}/${c.model}`))}
                </>
              ) : (
                <>
                  {recent.length ? <Text style={s.section}>Recent</Text> : null}
                  {recent.map((c) => row(c, `r-${c.provider}/${c.model}`))}
                  {groups.map((g) => (
                    <Pressable key={g.title} style={({ pressed }) => [s.item, pressed && s.pressed]} onPress={() => setGroup(g.title)}>
                      <View style={s.check}><Icon name="square.stack.3d.up" size={14} color={colors.text2} /></View>
                      <Text style={s.text} numberOfLines={1}>{g.title}</Text>
                      <Icon name="chevron.right" size={12} color={colors.text3} />
                    </Pressable>
                  ))}
                  <View style={s.divider} />
                  <Pressable style={({ pressed }) => [s.item, pressed && s.pressed]} onPress={() => { setOpen(false); onMore() }}>
                    <View style={s.check}><Icon name="slider.horizontal.3" size={14} color={colors.text2} /></View>
                    <Text style={s.text}>All models and thinking…</Text>
                  </Pressable>
                </>
              )}
            </ScrollView>
          </Glass>
        </Animated.View>
      </Modal>
    </>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  round: { width: sizes.inner, height: sizes.inner, borderRadius: sizes.inner / 2, alignItems: 'center', justifyContent: 'center', marginLeft: 8 },
  pill: { height: sizes.inner, borderRadius: sizes.inner / 2, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, marginLeft: 8, maxWidth: 170 },
  name: { color: colors.text2, fontSize: 14, fontFamily: font.text, flexShrink: 1 },
  pressedBtn: { transform: [{ scale: 0.94 }] },
  menu: { position: 'absolute', minWidth: 250, maxWidth: 320 },
  glass: { borderRadius: 24, paddingVertical: 6 },
  section: { color: colors.text3, fontSize: 13, paddingHorizontal: 18, paddingTop: 6, paddingBottom: 2 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, height: 44 },
  check: { width: 18, alignItems: 'center' },
  pressed: { backgroundColor: colors.pressed },
  text: { color: colors.text, fontSize: 16, flex: 1 },
  head: { fontWeight: '600' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: 4, marginHorizontal: 14 },
}))
