/**
 * What you get by holding a message, as on Grok Bot: a Liquid Glass sheet slides up over the dimmed chat
 * with a grabber, two rows of six reactions (the last one picks any emoji), then Reply / Mark as unread,
 * Copy / Select Text, and Report / Delete. Slide it down (or tap the chat) to close.
 * It replaces the old Copy sheet, and bubbles are no longer natively selectable, so there is one menu.
 */
import { useEffect, useState } from 'react'
import { Alert, Modal, Platform, Pressable, Share, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native'
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'
import { softSpring, softTiming } from '../lib/soft'
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import * as Clipboard from 'expo-clipboard'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { SFSymbol } from 'expo-symbols'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { useColors, themedStyles } from '../theme'
import { Icon } from './Icon'
import { Glass } from './Glass'
import { freezeChat, thawChat } from '../lib/chatFreeze'
import { copyFile, saveFile } from './openFile'
import { fileKind } from '@shared/lib/files'

/** Eleven reactions and a button for any other emoji: two rows of six, like the reference card. */
export const REACTIONS = ['👍', '👎', '❤️', '😂', '🎉', '😮', '🔥', '👀', '🙏', '😢', '💯']

type Row = { id: string; label: string; icon: SFSymbol; danger?: boolean }

export function MessageMenu({
  open, onClose, text, file, mine, requestId, mineReactions, info,
  onReact, onReply, onUnread, onAgain, profile, msgKey,
}: {
  open: boolean
  onClose: () => void
  /** The bubble that was held (kept for callers; the sheet leaves the chat in view instead of a copy). */
  preview?: string
  /** The whole message, for Copy and Select Text. */
  text: string
  /** The file or picture that was held: Copy and Share take it, not the words above it. */
  file?: { url: string; name: string; mime?: string }
  mine: boolean
  /** The real model + thinking line (assistant messages only), shown small at the foot of the sheet. */
  info?: string
  bubbleColor?: string
  requestId: string
  mineReactions: string[]
  onReact: (emoji: string) => void
  onReply: () => void
  onUnread: () => void
  /** Asks the same thing again; missing while the bot works, or when no question of yours came before it. */
  onAgain?: () => void
  profile: string
  msgKey: string
}) {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const { height: screenH } = useWindowDimensions()
  const [selecting, setSelecting] = useState(false)
  // The sheet's offset from its resting place: it rises from below the screen and follows a finger down.
  const y = useSharedValue(screenH)
  const spring = softSpring()
  useEffect(() => { if (open) y.value = withSpring(0, spring) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  // The chat under the menu holds still while it is up (lib/chatFreeze).
  useEffect(() => {
    if (!open) return
    freezeChat(true)
    return () => freezeChat(false)
  }, [open])
  const finish = () => { setSelecting(false); onClose() }
  /** Slides the sheet away, then closes. Actions call this so the menu leaves the way it came. */
  const close = () => { y.value = withTiming(screenH, softTiming(300), (done) => { if (done) scheduleOnRN(finish) }) }
  const leave = softTiming(280)
  const pan = usePanGesture({
    enabled: !selecting, // the text field scrolls instead while you pick text
    activeOffsetY: [-10000, 10],
    failOffsetX: [-24, 24],
    onUpdate: (e) => {
      'worklet'
      y.value = e.translationY > 0 ? e.translationY : e.translationY * 0.15
    },
    onDeactivate: (e) => {
      'worklet'
      if (y.value > 110 || e.velocityY > 900) {
        y.value = withTiming(screenH, leave, (done) => { if (done) scheduleOnRN(finish) })
      } else {
        y.value = withSpring(0, spring)
      }
    },
  })
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }))
  const dimStyle = useAnimatedStyle(() => ({ opacity: interpolate(y.value, [0, 420], [1, 0], 'clamp') }))
  const copy = (value: string) => {
    void Clipboard.setStringAsync(value)
    haptic('success')
    close()
  }
  const report = () => {
    close()
    const send = (reason: string) => {
      void hub.rest('/api/reports', { profile, key: msgKey, reason, snippet: text.slice(0, 400) })
        .then(() => { haptic('success'); Alert.alert('Reported', 'Saved on your PC, so this reply can be looked at later.') })
        .catch((e: Error) => Alert.alert('Not reported', e.message))
    }
    Alert.alert('Report this reply', 'It stays on your PC. The bot is not told.', [
      { text: 'Wrong or made up', onPress: () => send('Wrong or made up') },
      { text: 'Not what I asked', onPress: () => send('Not what I asked') },
      { text: 'Unsafe or harmful', onPress: () => send('Unsafe or harmful') },
      { text: 'Cancel', style: 'cancel' },
    ])
  }
  const otherEmoji = () => {
    if (Platform.OS !== 'ios') return
    finish()
    Alert.prompt('Add a reaction', 'Type any emoji.', (value) => {
      const emoji = Array.from(value.trim())[0]
      if (emoji) onReact(emoji)
    })
  }
  const groups: Row[][] = [
    [{ id: 'reply', label: 'Reply', icon: 'arrowshape.turn.up.left' }, ...(onAgain ? [{ id: 'again', label: 'Try again', icon: 'arrow.clockwise' as SFSymbol }] : []), ...(mine ? [] : [{ id: 'unread', label: 'Mark as unread', icon: 'message.badge' as SFSymbol }])],
    // No Copy Request ID: a developer item (KHA-62).
    [...(file ? [{ id: 'copy-file', label: fileKind(file.name, file.mime) === 'image' ? 'Copy Photo' : 'Copy File', icon: 'doc.on.doc' as SFSymbol }] : []),
      ...(!file || text.trim() ? [{ id: 'copy', label: file ? 'Copy Text' : 'Copy', icon: (file ? 'text.alignleft' : 'doc.on.doc') as SFSymbol }, { id: 'select', label: 'Select Text', icon: 'character.cursor.ibeam' as SFSymbol }] : []),
      { id: 'share', label: 'Share', icon: 'square.and.arrow.up' }],
    [...(mine ? [] : [{ id: 'report', label: 'Report', icon: 'flag' as SFSymbol, danger: true }]),
      { id: 'delete', label: 'Delete', icon: 'trash' as SFSymbol, danger: true }],
  ]
  const pick = (id: string) => {
    haptic('selection')
    if (id === 'reply') { close(); onReply() }
    else if (id === 'unread') { close(); onUnread() }
    else if (id === 'again') { close(); thawChat(); onAgain?.() }
    // Over the open sheet: iOS can't show its share sheet while this one is leaving.
    else if (id === 'copy-file' && file) void copyFile(file).then((done) => { if (done) { haptic('success'); close() } }).catch((e: Error) => Alert.alert('Not copied', e.message))
    else if (id === 'share' && file) void saveFile(file)
    else if (id === 'share') void Share.share({ message: text }).then((r) => { if (r.action === Share.sharedAction) close() }).catch((e: Error) => Alert.alert('Not shared', e.message))
    else if (id === 'copy') copy(text)
    else if (id === 'select') setSelecting(true)
    else if (id === 'report') report()
    else if (id === 'delete') {
      close()
      Alert.alert('Delete this message?', 'It disappears from this chat on your phone and your PC.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => { haptic('success'); void useGroove.getState().deleteMessage(profile, msgKey) } },
      ])
    }
  }
  return (
    <Modal visible={open} transparent animationType="none" onRequestClose={close} statusBarTranslucent>
      <GestureHandlerRootView style={StyleSheet.absoluteFill}>
        <Animated.View style={[StyleSheet.absoluteFill, s.dim, dimStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close menu" />
        </Animated.View>
        <View style={[s.stack, { paddingTop: insets.top + 12, paddingBottom: Math.max(insets.bottom - 14, 8) }]} pointerEvents="box-none">
          <GestureDetector gesture={pan}>
            <Animated.View style={[s.sheetWrap, sheetStyle]}>
              <Glass style={s.sheet}>
                <View style={s.grabber} />
                {selecting ? (
                  <View style={s.select}>
                    <View style={s.selectHead}>
                      <Text style={s.selectTitle}>Select Text</Text>
                      <Pressable onPress={close} hitSlop={10} accessibilityRole="button"><Text style={s.done}>Done</Text></Pressable>
                    </View>
                    {/* A read-only text field: iOS lets you drag the handles to pick any part, then Copy or Look Up. */}
                    <TextInput value={text} editable={false} multiline scrollEnabled style={s.selectText} keyboardAppearance={colors.scheme} />
                  </View>
                ) : (
                  <>
                    <View style={s.grid}>
                      {[REACTIONS.slice(0, 6), REACTIONS.slice(6)].map((line, li) => (
                        <View key={li} style={s.gridRow}>
                          {line.map((e) => (
                            <Pressable key={e} onPress={() => { haptic('selection'); onReact(e); close() }} accessibilityLabel={`React ${e}`}
                              style={({ pressed }) => [s.cell, mineReactions.includes(e) && s.cellOn, pressed && s.cellPressed]}>
                              <Text style={s.emoji}>{e}</Text>
                            </Pressable>
                          ))}
                          {li === 1 && (
                            <Pressable onPress={otherEmoji} accessibilityLabel="Another emoji" style={({ pressed }) => [s.cell, pressed && s.cellPressed]}>
                              <Icon name="face.smiling" size={24} color={colors.text2} />
                            </Pressable>
                          )}
                        </View>
                      ))}
                    </View>
                    {groups.map((g, gi) => (
                      <View key={gi} style={s.group}>
                        {g.map((r, ri) => (
                          <Pressable key={r.id} onPress={() => pick(r.id)} accessibilityRole="button"
                            style={({ pressed }) => [s.row, pressed && s.rowPressed]}>
                            <View style={s.icon}><Icon name={r.icon} size={19} color={r.danger ? colors.danger : colors.text} /></View>
                            <View style={[s.rowBody, ri > 0 && s.rowLine]}>
                              <Text style={[s.rowText, r.danger && { color: colors.danger }]}>{r.label}</Text>
                            </View>
                          </Pressable>
                        ))}
                      </View>
                    ))}
                    {info ? <Text style={s.info}>{info}</Text> : null}
                  </>
                )}
              </Glass>
            </Animated.View>
          </GestureDetector>
        </View>
      </GestureHandlerRootView>
    </Modal>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  dim: { backgroundColor: 'rgba(0,0,0,0.42)' },
  stack: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: 8 },
  // A dark backing under the glass keeps the actions readable over a busy chat, like Grok's sheet.
  sheetWrap: { borderRadius: 44, backgroundColor: colors.glass, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 30, shadowOffset: { width: 0, height: -4 } },
  sheet: { borderRadius: 44, overflow: 'hidden', paddingHorizontal: 14, paddingBottom: 14, gap: 10 },
  grabber: { alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: colors.text3, marginTop: 7, marginBottom: 6 },
  grid: { gap: 12, paddingHorizontal: 6, paddingTop: 6, paddingBottom: 6 },
  gridRow: { flexDirection: 'row', justifyContent: 'space-between' },
  cell: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.pressed },
  cellOn: { backgroundColor: colors.selected },
  cellPressed: { transform: [{ scale: 0.9 }] },
  emoji: { fontSize: 25 },
  info: { textAlign: 'center', color: colors.text3, fontSize: 12, paddingTop: 2, paddingBottom: 2 },
  group: { backgroundColor: colors.subtle, borderRadius: 22, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', height: 50, paddingLeft: 16 },
  icon: { width: 26, marginRight: 14, alignItems: 'center' },
  rowBody: { flex: 1, alignSelf: 'stretch', justifyContent: 'center' },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.glassLine },
  rowPressed: { backgroundColor: colors.pressed },
  rowText: { color: colors.text, fontSize: 17 },
  select: { gap: 8 },
  selectHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, paddingTop: 4 },
  selectTitle: { color: colors.text, fontSize: 17, fontWeight: '600' },
  done: { color: colors.text, fontSize: 17, fontWeight: '600' },
  selectText: { color: colors.text, fontSize: 17, lineHeight: 23, paddingHorizontal: 8, paddingBottom: 8, maxHeight: 460 },
}))
