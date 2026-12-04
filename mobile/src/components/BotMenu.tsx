/**
 * Holding a bot on the home screen, as on Grok Bot: the bot's last message lifts out where the row was,
 * with a Liquid Glass menu under it (Mark Read, Pin, Move to, Share as Template, Hide, More).
 * Move to and More open in place the way iOS 26 sub-menus do: the menu dims and a second glass card
 * with the sub-items grows over it from the row you tapped (tap its header or a dimmed row to go back).
 */
import { useState } from 'react'
import { Alert, Modal, Pressable, Share, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import Animated, { Easing, FadeIn, Keyframe, LinearTransition, ReduceMotion } from 'react-native-reanimated'
import * as Clipboard from 'expo-clipboard'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { SFSymbol } from 'expo-symbols'
import { plain, previewOf } from '@shared/lib/chat'
import type { Bot } from '@shared/types'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { Avatar } from './Avatar'
import { Glass } from './Glass'
import { Icon } from './Icon'
import { useColors, themedStyles } from '../theme'

type Entry = { id: string; label: string; icon: SFSymbol; danger?: boolean; sub?: boolean; on?: boolean }

/** Sizes measured from Grok Bot's menu (3x screenshots ÷ 3). */
const ROW = 46
const PAD = 8
const HEAD = 50
const GAP = 10
const MENU_W = 250
const motion = ReduceMotion.System
const grow = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.88 }] },
  100: { opacity: 1, transform: [{ scale: 1 }] },
}).duration(190)
const open = new Keyframe({
  0: { opacity: 0, transform: [{ scaleY: 0.82 }] },
  100: { opacity: 1, transform: [{ scaleY: 1 }] },
}).duration(170)
const shift = LinearTransition.duration(200).easing(Easing.out(Easing.cubic)).reduceMotion(motion)

const fail = (e: Error) => Alert.alert('That didn’t work', e.message)

/** Pin a bot to the top of the home screen, or unpin it. Several bots can be pinned. Also used by swiping a row left. */
export function pinBot(bot: Bot) {
  void useGroove.getState().updateBot(bot.profile, { featured: !bot.featured }).catch(fail)
}

/** Hide a bot from the home screen; Settings, Hidden bots brings it back. Also used by swiping a row left. */
export function hideBot(bot: Bot) {
  void useGroove.getState().updateBot(bot.profile, { hidden: true })
    .then(() => Alert.alert(`${bot.name} is hidden`, 'Bring it back from Settings, Hidden bots.'))
    .catch(fail)
}

/** at: where the held row starts on screen (its top, in window points), so the card lifts out of it. */
export function BotMenu({ bot, onClose, at }: { bot: Bot; onClose: () => void; at?: number }) {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const { height: screenH, width: screenW } = useWindowDimensions()
  const unread = useGroove((s) => !!s.unread[bot.profile])
  const sections = useGroove((s) => s.sections)
  const chat = useGroove((s) => s.chats[bot.profile])
  const [level, setLevel] = useState<'main' | 'move' | 'more'>('main')
  const [previewH, setPreviewH] = useState(0)
  const text = (chat?.loaded ? previewOf(chat) : bot.preview ? plain(bot.preview) : '')?.slice(0, 450) || bot.role || ''

  const main: Entry[] = [
    { id: 'read', label: unread ? 'Mark Read' : 'Mark Unread', icon: unread ? 'checkmark.circle' : 'message.badge' },
    { id: 'pin', label: bot.featured ? 'Unpin' : 'Pin', icon: bot.featured ? 'pin.slash' : 'pin' },
    { id: 'move', label: 'Move to', icon: 'folder', sub: true },
    { id: 'share', label: 'Share as Template…', icon: 'square.and.arrow.up' },
    { id: 'hide', label: 'Hide', icon: 'eye.slash', danger: true },
    { id: 'more', label: 'More', icon: 'ellipsis', sub: true },
  ]
  const move: Entry[] = [
    ...sections.map((name) => ({ id: `group:${name}`, label: name, icon: 'folder' as SFSymbol, on: bot.section === name })),
    { id: 'unassigned', label: 'No group', icon: 'tray', on: !bot.section },
  ]
  const more: Entry[] = [
    { id: 'copy-id', label: 'Copy ID', icon: 'doc.on.doc' },
    { id: 'clear', label: 'Clear Chat', icon: 'trash', danger: true },
  ]

  const pick = (id: string) => {
    haptic('selection')
    const st = useGroove.getState()
    if (id === 'move' || id === 'more') return setLevel(level === id ? 'main' : id)
    if (level !== 'main' && main.some((r) => r.id === id)) return setLevel('main') // a dimmed row closes the sub-menu first
    onClose()
    if (id === 'read') (unread ? st.markRead : st.markUnread)(bot.profile)
    else if (id === 'pin') pinBot(bot)
    else if (id.startsWith('group:') || id === 'unassigned') {
      const section = id === 'unassigned' ? null : id.slice(6)
      void hub.rest('/api/roster/move', { kind: 'bot', id: bot.profile, section, before: null }).then(() => st.loadRoster()).catch(fail)
    } else if (id === 'share') {
      void Share.share({ message: `# ${bot.name}\n\n${bot.description || bot.role || 'Ghost Bot'}` }).catch(() => {})
    } else if (id === 'hide') hideBot(bot)
    else if (id === 'copy-id') {
      void Clipboard.setStringAsync(bot.profile).then(() => haptic('success'))
    } else if (id === 'clear') {
      Alert.alert(`Clear ${bot.name}'s chat?`, 'The conversation is saved in the archive on your PC, and a new empty chat starts. The bot keeps its memory.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Clear', style: 'destructive', onPress: () => void st.newChat(bot.profile) },
      ])
    }
  }

  const row = (r: Entry, inSub = false) => (
    <Pressable key={r.id} onPress={() => pick(r.id)} accessibilityRole="button" accessibilityState={r.on ? { selected: true } : undefined}
      style={({ pressed }) => [s.row, pressed && s.rowPressed]}>
      <View style={s.icon}><Icon name={r.icon} size={19} color={r.danger ? colors.danger : colors.text} /></View>
      <Text style={[s.rowText, r.danger && { color: colors.danger }]} numberOfLines={1}>{r.label}</Text>
      {r.on ? <Icon name="checkmark" size={14} color={colors.text2} /> : null}
      {r.sub && !inSub ? <Icon name="chevron.right" size={13} color={colors.text2} /> : null}
    </Pressable>
  )

  // Everything has a fixed height, so the stack can be placed before it draws: under the held row when
  // it fits, moved up when the menu (or an opened sub-menu) would run past the bottom.
  const menuH = PAD * 2 + main.length * ROW
  const subItems = level === 'move' ? move : level === 'more' ? more : []
  const trigger = main.findIndex((r) => r.id === level)
  const subTop = PAD + trigger * ROW - 4
  const subH = level === 'main' ? 0 : HEAD + StyleSheet.hairlineWidth + subItems.length * ROW + PAD
  const below = Math.max(0, subTop + subH - menuH)
  const total = previewH + GAP + menuH + below
  const want = (at ?? insets.top + 60) - 4
  const top = Math.max(insets.top + 8, Math.min(want, screenH - insets.bottom - 16 - total))
  const left = Math.min(64, Math.max(16, screenW * 0.15))
  const opened = main[trigger]

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={StyleSheet.absoluteFill}>
        <Pressable style={[StyleSheet.absoluteFill, s.dim]} onPress={onClose} accessibilityLabel="Close menu" />
        <Animated.View layout={shift} style={[s.stack, { top, left, right: 16, opacity: previewH ? 1 : 0 }]} pointerEvents="box-none">
          <Animated.View entering={FadeIn.duration(140).reduceMotion(motion)} style={s.preview}
            onLayout={(e) => setPreviewH(Math.round(e.nativeEvent.layout.height))}>
            <View style={s.head}>
              <Avatar bot={bot} size={30} />
              <Text style={s.name} numberOfLines={1}>{bot.name}</Text>
            </View>
            {text ? <View style={s.bubble}><Text style={s.bubbleText} numberOfLines={7}>{text}</Text></View> : null}
          </Animated.View>
          <View style={{ width: MENU_W, marginTop: GAP, paddingBottom: below }}>
            <Animated.View entering={grow.reduceMotion(motion)} style={s.menuWrap}>
              <Glass style={s.menu}>
                <View style={[s.list, level !== 'main' && s.dimmed]}>{main.map((r) => row(r))}</View>
              </Glass>
            </Animated.View>
            {opened ? (
              <Animated.View key={level} entering={open.reduceMotion(motion)} style={[s.subWrap, { top: subTop }]}>
                <Glass style={s.sub}>
                  <Pressable onPress={() => pick(opened.id)} accessibilityRole="button" accessibilityState={{ expanded: true }}
                    style={({ pressed }) => [s.row, s.subHead, pressed && s.rowPressed]}>
                    <View style={s.icon}><Icon name={opened.icon} size={19} color={colors.text} /></View>
                    <Text style={[s.rowText, s.subTitle]} numberOfLines={1}>{opened.label}</Text>
                    <Icon name="chevron.down" size={13} color={colors.text} />
                  </Pressable>
                  <View style={s.subLine} />
                  <View style={s.subList}>{subItems.map((r) => row(r, true))}</View>
                </Glass>
              </Animated.View>
            ) : null}
          </View>
        </Animated.View>
      </View>
    </Modal>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  dim: { backgroundColor: 'rgba(0,0,0,0.5)' },
  stack: { position: 'absolute' },
  preview: { backgroundColor: colors.surface, borderRadius: 26, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassLine },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, height: 54,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassLine },
  name: { color: colors.text, fontSize: 17, fontWeight: '600', flex: 1 },
  bubble: { margin: 14, alignSelf: 'flex-start', maxWidth: '92%', backgroundColor: colors.bubbleTop, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10 },
  bubbleText: { color: colors.text, fontSize: 16.5, lineHeight: 23 },
  menuWrap: { borderRadius: 30, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 24, shadowOffset: { width: 0, height: 10 } },
  menu: { borderRadius: 30, overflow: 'hidden' },
  list: { paddingVertical: PAD, paddingHorizontal: 6 },
  dimmed: { opacity: 0.4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: ROW, paddingHorizontal: 14, borderRadius: 16 },
  rowPressed: { backgroundColor: colors.pressed },
  icon: { width: 24, alignItems: 'center' },
  rowText: { color: colors.text, fontSize: 17, flex: 1 },
  // The sub-menu sits on a near-solid backing, so the dimmed items under it don't show through the glass.
  subWrap: { position: 'absolute', left: -6, right: -6, borderRadius: 28, backgroundColor: colors.glass, shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 26, shadowOffset: { width: 0, height: 12 } },
  sub: { borderRadius: 28, overflow: 'hidden', paddingHorizontal: 6, paddingBottom: PAD },
  subHead: { height: HEAD, marginTop: 0 },
  subTitle: { fontWeight: '600' },
  subLine: { height: StyleSheet.hairlineWidth, backgroundColor: colors.selected, marginHorizontal: 14 },
  subList: { paddingTop: 0 },
}))
