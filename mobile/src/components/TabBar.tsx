/**
 * The bottom bar of the main screen: Search on the left, Home (the ghost) in the middle, Canvas on the right.
 * One Liquid Glass capsule with a lighter pill behind the current page. The pill follows the pages while you
 * swipe between them, and you can also drag along the bar itself to move between pages.
 */
import { useRef } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Animated, { interpolate, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import { Glass } from './Glass'
import { Icon } from './Icon'
import { GhostLogo } from './GhostLogo'
import { haptic } from '../lib/haptics'
import { useColors, themedStyles } from '../theme'

export const TAB_W = 76
export const TAB_H = 52
const PAD = 5
export const BAR_H = TAB_H + PAD * 2

export type Tab = 0 | 1 | 2
const LABELS = ['Search', 'Home', 'Canvas'] as const

export function TabBar({ pos, page, onPick, onScrub, canvasBadge = 0 }: {
  /** The pager's position, 0 to 2, live while swiping. */
  pos: SharedValue<number>
  page: Tab
  onPick: (tab: Tab) => void
  /** Dragging along the bar moves the pages with the finger (value 0 to 2); `done` settles on a page. */
  onScrub: (value: number, done: boolean) => void
  /** Tasks added to the Canvas since you last opened it: a red bubble at the top right of its icon. */
  canvasBadge?: number
}) {
  const colors = useColors()
  const s = useStyles()
  const pill = useAnimatedStyle(() => ({ transform: [{ translateX: interpolate(pos.value, [0, 2], [0, TAB_W * 2], 'clamp') }] }))
  const start = useSharedValue(0)
  // A drag along the bar must not also count as a tap on the button it started on.
  const dragged = useRef(0)
  const markDrag = () => { dragged.current = Date.now() }
  const scrub = usePanGesture({
    activeOffsetX: [-8, 8],
    onActivate: () => { 'worklet'; start.value = pos.value },
    onUpdate: (e) => {
      'worklet'
      scheduleOnRN(markDrag)
      scheduleOnRN(onScrub, Math.min(2, Math.max(0, start.value + e.translationX / TAB_W)), false)
    },
    onDeactivate: (e) => {
      'worklet'
      scheduleOnRN(markDrag)
      scheduleOnRN(onScrub, Math.min(2, Math.max(0, start.value + e.translationX / TAB_W)), true)
    },
  })
  const tint = (i: Tab) => (page === i ? colors.text : colors.text2)
  return (
    <GestureDetector gesture={scrub}>
      <View>
        <Glass interactive style={s.bar}>
          <Animated.View style={[s.pill, pill]} pointerEvents="none" />
          {([0, 1, 2] as Tab[]).map((i) => (
            <Pressable key={i} onPress={() => { if (Date.now() - dragged.current < 400) return; haptic('selection'); onPick(i) }} style={s.tab} hitSlop={4}
              accessibilityRole="tab" accessibilityLabel={i === 2 && canvasBadge ? `${LABELS[i]}, ${canvasBadge} new` : LABELS[i]} accessibilityState={{ selected: page === i }}>
              {i === 0 && <Icon name="magnifyingglass" size={22} color={tint(0)} />}
              {i === 1 && <View style={{ opacity: page === 1 ? 1 : 0.7 }}><GhostLogo size={30} /></View>}
              {i === 2 && <Icon name="point.3.connected.trianglepath.dotted" size={22} color={tint(2)} />}
              {i === 2 && canvasBadge > 0 && (
                <View style={s.badge} pointerEvents="none" accessibilityLabel={`${canvasBadge} new task${canvasBadge === 1 ? '' : 's'}`}>
                  <Text style={s.badgeText}>{canvasBadge > 9 ? '9+' : canvasBadge}</Text>
                </View>
              )}
            </Pressable>
          ))}
        </Glass>
      </View>
    </GestureDetector>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  bar: { flexDirection: 'row', padding: PAD, height: BAR_H, borderRadius: BAR_H / 2 },
  tab: { width: TAB_W, height: TAB_H, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 6, right: 14, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: '#ff3b30', alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] },
  pill: { position: 'absolute', left: PAD, top: PAD, width: TAB_W, height: TAB_H, borderRadius: TAB_H / 2, backgroundColor: colors.selected },
}))
