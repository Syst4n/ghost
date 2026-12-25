/**
 * The soft menu you get by holding a row: what you held lifts out on a card, with the choices on Liquid Glass under it.
 * The same look as holding a bot (BotMenu); threads use it (KHA-161).
 */
import { useState } from 'react'
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import Animated, { Keyframe, ReduceMotion } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { SFSymbol } from 'expo-symbols'
import type { Bot } from '@shared/types'
import { haptic } from '../lib/haptics'
import { softCurve, softIn } from '../lib/soft'
import { themedStyles, useColors } from '../theme'
import { Avatar } from './Avatar'
import { Glass } from './Glass'
import { Icon } from './Icon'

export type HoldEntry = { label: string; icon: SFSymbol; danger?: boolean; onPress: () => void }

const ROW = 46
const PAD = 8
const GAP = 10
const MENU_W = 250
const grow = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.92 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: softCurve },
}).duration(380).reduceMotion(ReduceMotion.System)

/** at: where the held row starts on the screen, so the card lifts out of it. */
export function HoldMenu({ bot, title, text, entries, at, onClose }: {
  bot: Bot; title: string; text?: string; entries: HoldEntry[]; at: number; onClose: () => void
}) {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const { height, width } = useWindowDimensions()
  const [cardH, setCardH] = useState(0)
  const total = cardH + GAP + PAD * 2 + entries.length * ROW
  const top = Math.max(insets.top + 8, Math.min(at - 4, height - insets.bottom - 16 - total))
  const left = Math.min(64, Math.max(16, width * 0.15))
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={StyleSheet.absoluteFill}>
        <Pressable style={[StyleSheet.absoluteFill, s.dim]} onPress={onClose} accessibilityLabel="Close menu" />
        <View style={[s.stack, { top, left, right: 16, opacity: cardH ? 1 : 0 }]} pointerEvents="box-none">
          <Animated.View entering={softIn} style={s.card} onLayout={(e) => setCardH(Math.round(e.nativeEvent.layout.height))}>
            <View style={s.head}>
              <Avatar bot={bot} size={30} />
              <Text style={s.title} numberOfLines={2}>{title}</Text>
            </View>
            {text ? <Text style={s.text} numberOfLines={5}>{text}</Text> : null}
          </Animated.View>
          <Animated.View entering={grow} style={s.menuWrap}>
            <Glass style={s.menu}>
              {entries.map((e) => (
                <Pressable key={e.label} onPress={() => { haptic('selection'); onClose(); e.onPress() }} accessibilityRole="button"
                  style={({ pressed }) => [s.row, pressed && s.pressed]}>
                  <View style={s.icon}><Icon name={e.icon} size={19} color={e.danger ? colors.danger : colors.text} /></View>
                  <Text style={[s.rowText, e.danger && { color: colors.danger }]} numberOfLines={1}>{e.label}</Text>
                </Pressable>
              ))}
            </Glass>
          </Animated.View>
        </View>
      </View>
    </Modal>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  dim: { backgroundColor: 'rgba(0,0,0,0.5)' },
  stack: { position: 'absolute' },
  card: { backgroundColor: colors.surface, borderRadius: 26, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassLine, paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { color: colors.text, fontSize: 17, fontWeight: '600', flex: 1 },
  text: { color: colors.text2, fontSize: 15.5, lineHeight: 21 },
  menuWrap: { width: MENU_W, marginTop: GAP, borderRadius: 30, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 24, shadowOffset: { width: 0, height: 10 } },
  menu: { borderRadius: 30, overflow: 'hidden', paddingVertical: PAD, paddingHorizontal: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: ROW, paddingHorizontal: 14, borderRadius: 16 },
  pressed: { backgroundColor: colors.pressed },
  icon: { width: 24, alignItems: 'center' },
  rowText: { color: colors.text, fontSize: 17, flex: 1 },
}))
