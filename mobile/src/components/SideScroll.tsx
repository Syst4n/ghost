/**
 * A row that scrolls sideways inside a chat message: a wide table, several photos. When its content is wider than
 * the message, a sideways drag that starts on it scrolls it, and the message's reply swipe and the page swipe wait
 * (Owner, 20 Dec 2026: a wide table was cut off at the bubble's edge, because those swipes took the drag). When it
 * fits, it steps aside and the message swipes as before. With `bar`, a small scroll bar stays under a row that is
 * wider than its box, so you can see there is more to the side (Owner, 22 Dec 2026).
 */
import { useState, type ReactNode } from 'react'
import { StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { ScrollView } from 'react-native-gesture-handler'
import { useMessageSwipe, usePageSwipe } from '../lib/pageSwipe'
import { useColors } from '../theme'

export function SideScroll({ style, children, paging, bar, onScroll }: {
  style?: StyleProp<ViewStyle>; children: ReactNode; paging?: boolean; bar?: boolean
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void
}) {
  const message = useMessageSwipe()
  const page = usePageSwipe()
  const [box, setBox] = useState(0)
  const [content, setContent] = useState(0)
  const wide = box > 0 && content > box + 1
  const block = [message, page].filter((g): g is NonNullable<typeof g> => !!g)
  const colors = useColors()
  const x = useSharedValue(0)
  // The thumb is as long as the share of the row on screen, and runs the track as the row scrolls.
  const thumb = wide ? Math.max(24, (box * box) / content) : 0
  const move = useAnimatedStyle(() => ({
    transform: [{ translateX: wide ? Math.min(1, Math.max(0, x.value / (content - box))) * (box - thumb) : 0 }],
  }))
  const row = (
    <ScrollView horizontal style={[s.row, style]} showsHorizontalScrollIndicator={false} pagingEnabled={paging}
      directionalLockEnabled scrollEnabled={wide} enabled={wide} block={wide && block.length ? block : undefined}
      onLayout={(e) => setBox(e.nativeEvent.layout.width)} onContentSizeChange={(w) => setContent(w)}
      onScroll={(e) => { x.value = e.nativeEvent.contentOffset.x; onScroll?.(e) }} scrollEventThrottle={16}>
      {children}
    </ScrollView>
  )
  if (!bar) return row
  return (
    <View>
      {row}
      {wide && (
        <View style={[s.track, { width: box, backgroundColor: colors.subtle }]} pointerEvents="none">
          <Animated.View style={[s.thumb, { width: thumb, backgroundColor: colors.text3 }, move]} />
        </View>
      )}
    </View>
  )
}

const s = StyleSheet.create({
  // Only as tall as what is in it. A scroll view grows into free height by default, and inside a chat bubble that
  // made the bubble far taller than its words, with the empty part under them (Owner, 25 Dec 2026).
  row: { flexGrow: 0 },
  track: { height: 3, borderRadius: 1.5, marginTop: 4, overflow: 'hidden' },
  thumb: { height: 3, borderRadius: 1.5 },
})
