/**
 * Add group at the end of the bot list (KHA-165), and holding a group name on the home screen (Owner, 24 Nov): the same Liquid Glass menu as a held bot, with
 * Move Up, Move Down, Rename and Delete. Deleting a group keeps its bots; they move to Unassigned.
 */
import { Alert, Modal, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import Animated, { Keyframe, ReduceMotion } from 'react-native-reanimated'
import { softCurve, softIn } from '../lib/soft'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { SFSymbol } from 'expo-symbols'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { Glass } from './Glass'
import { Icon } from './Icon'
import { useColors, themedStyles } from '../theme'

const ROW = 46
const PAD = 8
const HEAD = 54
const GAP = 10
const MENU_W = 250
const motion = ReduceMotion.System
const grow = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.92 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: softCurve },
}).duration(380)

const fail = (e: Error) => Alert.alert('That didn’t work', e.message)

/** Asks for a name and adds an empty group at the end; bots go in with Move to. A name the hub refuses is asked again. */
export function addGroup(typed = '') {
  const save = (name?: string) => {
    if (!name?.trim()) return
    void hub.rest('/api/sections/edit', { action: 'add', name: name.trim() }).then(() => useGroove.getState().loadRoster())
      .catch((e: Error) => Alert.alert('That didn’t work', e.message, [{ text: 'OK', onPress: () => addGroup(name) }]))
  }
  if (Platform.OS === 'ios') {
    Alert.prompt('New group', 'Then hold a bot and choose Move to.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Add', onPress: (name?: string) => save(name) },
    ], 'plain-text', typed, 'default')
  } else save(globalThis.prompt?.('New group', typed) ?? undefined)
}

/** before: the group this one goes in front of (null = last). Up and down follow the groups on screen. */
export function GroupMenu({ name, count, shown, at, onClose }: {
  name: string; count: number; shown: string[]; at: number; onClose: () => void
}) {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const { height: screenH, width: screenW } = useWindowDimensions()
  const sections = useGroove((s) => s.sections)
  const i = shown.indexOf(name)
  const prev = i > 0 ? shown[i - 1] : undefined
  const next = i >= 0 && i < shown.length - 1 ? shown[i + 1] : undefined
  const entries: { id: string; label: string; icon: SFSymbol; danger?: boolean; off?: boolean }[] = [
    { id: 'up', label: 'Move Up', icon: 'arrow.up', off: !prev },
    { id: 'down', label: 'Move Down', icon: 'arrow.down', off: !next },
    { id: 'rename', label: 'Rename', icon: 'pencil' },
    { id: 'delete', label: 'Delete Group', icon: 'trash', danger: true },
  ]

  const reload = () => useGroove.getState().loadRoster()
  const move = (before: string | null) => {
    // Shown at once; the hub's roster event confirms it.
    const list = sections.filter((x) => x !== name)
    list.splice(before === null ? list.length : list.indexOf(before), 0, name)
    useGroove.setState({ sections: list })
    void hub.rest('/api/roster/move', { kind: 'group', id: name, before }).then(reload).catch((e: Error) => { void reload(); fail(e) })
  }
  const edit = (body: Record<string, string>) =>
    void hub.rest('/api/sections/edit', { name, ...body }).then(reload).catch(fail)

  const pick = (id: string) => {
    haptic('selection')
    onClose()
    if (id === 'up' && prev) move(prev)
    else if (id === 'down' && next) {
      const after = sections[sections.indexOf(next) + 1]
      move(after ?? null)
    } else if (id === 'rename') {
      if (Platform.OS === 'ios') {
        Alert.prompt('Rename group', undefined, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Save', onPress: (to?: string) => { if (to?.trim() && to.trim() !== name) edit({ action: 'rename', to: to.trim() }) } },
        ], 'plain-text', name, 'default')
      } else {
        const to = globalThis.prompt?.('Rename group', name)
        if (to?.trim() && to.trim() !== name) edit({ action: 'rename', to: to.trim() })
      }
    } else if (id === 'delete') {
      Alert.alert(`Delete ${name}?`, count ? `Its ${count === 1 ? 'bot moves' : `${count} bots move`} to Unassigned. No bot is deleted.` : undefined, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => edit({ action: 'delete' }) },
      ])
    }
  }

  const total = HEAD + GAP + PAD * 2 + entries.length * ROW
  const top = Math.max(insets.top + 8, Math.min(at - 4, screenH - insets.bottom - 16 - total))
  const left = Math.min(64, Math.max(16, screenW * 0.15))

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={StyleSheet.absoluteFill}>
        <Pressable style={[StyleSheet.absoluteFill, s.dim]} onPress={onClose} accessibilityLabel="Close menu" />
        <View style={[s.stack, { top, left, right: 16 }]} pointerEvents="box-none">
          <Animated.View entering={softIn} style={s.head}>
            <Icon name="folder" size={19} color={colors.text2} />
            <Text style={s.name} numberOfLines={1}>{name}</Text>
            <Text style={s.count}>{count} {count === 1 ? 'bot' : 'bots'}</Text>
          </Animated.View>
          <Animated.View entering={grow.reduceMotion(motion)} style={[s.menuWrap, { width: MENU_W, marginTop: GAP }]}>
            <Glass style={s.menu}>
              <View style={s.list}>
                {entries.map((r) => (
                  <Pressable key={r.id} onPress={() => pick(r.id)} disabled={r.off} accessibilityRole="button" accessibilityState={{ disabled: !!r.off }}
                    style={({ pressed }) => [s.row, pressed && s.rowPressed, r.off && s.off]}>
                    <View style={s.icon}><Icon name={r.icon} size={19} color={r.danger ? colors.danger : colors.text} /></View>
                    <Text style={[s.rowText, r.danger && { color: colors.danger }]} numberOfLines={1}>{r.label}</Text>
                  </Pressable>
                ))}
              </View>
            </Glass>
          </Animated.View>
        </View>
      </View>
    </Modal>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  dim: { backgroundColor: 'rgba(0,0,0,0.5)' },
  stack: { position: 'absolute' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, height: HEAD, alignSelf: 'flex-start', minWidth: MENU_W,
    backgroundColor: colors.surface, borderRadius: 26, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassLine },
  name: { color: colors.text, fontSize: 17, fontWeight: '600', flexShrink: 1 },
  count: { color: colors.text3, fontSize: 15, marginLeft: 'auto' },
  menuWrap: { borderRadius: 30, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 24, shadowOffset: { width: 0, height: 10 } },
  menu: { borderRadius: 30, overflow: 'hidden' },
  list: { paddingVertical: PAD, paddingHorizontal: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: ROW, paddingHorizontal: 14, borderRadius: 16 },
  rowPressed: { backgroundColor: colors.pressed },
  off: { opacity: 0.35 },
  icon: { width: 24, alignItems: 'center' },
  rowText: { color: colors.text, fontSize: 17, flex: 1 },
}))
