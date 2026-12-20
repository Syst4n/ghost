/**
 * A row that scrolls sideways inside a chat message: a wide table, several photos. When its content is wider than
 * the message, a sideways drag that starts on it scrolls it, and the message's reply swipe and the page swipe wait
 * (Owner, 20 Dec 2026: a wide table was cut off at the bubble's edge, because those swipes took the drag). When it
 * fits, it steps aside and the message swipes as before.
 */
import { useState, type ReactNode } from 'react'
import type { NativeScrollEvent, NativeSyntheticEvent, StyleProp, ViewStyle } from 'react-native'
import { ScrollView } from 'react-native-gesture-handler'
import { useMessageSwipe, usePageSwipe } from '../lib/pageSwipe'

export function SideScroll({ style, children, paging, onScroll }: {
  style?: StyleProp<ViewStyle>; children: ReactNode; paging?: boolean
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void
}) {
  const message = useMessageSwipe()
  const page = usePageSwipe()
  const [box, setBox] = useState(0)
  const [content, setContent] = useState(0)
  const wide = box > 0 && content > box + 1
  const block = [message, page].filter((g): g is NonNullable<typeof g> => !!g)
  return (
    <ScrollView horizontal style={style} showsHorizontalScrollIndicator={false} pagingEnabled={paging}
      directionalLockEnabled scrollEnabled={wide} enabled={wide} block={wide && block.length ? block : undefined}
      onLayout={(e) => setBox(e.nativeEvent.layout.width)} onContentSizeChange={(w) => setContent(w)}
      onScroll={onScroll} scrollEventThrottle={32}>
      {children}
    </ScrollView>
  )
}
