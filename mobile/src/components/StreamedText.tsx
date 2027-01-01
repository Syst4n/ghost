/** An answer while the bot writes it: words come in evenly and fade in (KHA-154; the pace is in lib/streamText). */
import { useEffect, useRef, useState } from 'react'
import { useLayoutState } from '@shopify/flash-list'
import { useReducedMotion } from 'react-native-reanimated'
import { View, type StyleProp, type ViewStyle } from 'react-native'
import { splitBubbles } from '@shared/lib/chat'
import { Markdown } from './Markdown'
import { FADE_STEPS, TICK_MS, nextShown, safeCut, tidyPartial } from '../lib/streamText'

/** How far each answer has come, so a row the list draws again goes on where it was instead of starting over. */
const progress = new Map<string, number>()
/** An answer already this long when it first shows (the chat was opened half-way through) is not replayed. */
const REPLAY_MAX = 80

export function StreamedText({ id, text, ended, linkColor, box, onDone }: { id: string; text: string; ended: boolean; linkColor?: string; box?: StyleProp<ViewStyle>; onDone: () => void }) {
  const still = useReducedMotion()
  const [first] = useState(() => progress.get(id) ?? (text.length > REPLAY_MAX ? text.length : 0))
  // The last few positions, oldest first: the letters between them are the ones still fading in.
  // The first letters are there from the first frame: an empty answer took the place of "Thinking" for a moment, and
  // the chat dropped by 34 points and came back up (Owner's iPhone, 30 Dec 2026).
  const [marks, setMarks] = useLayoutState<number[]>(() => FADE_STEPS.map(() => first).concat(first || safeCut(text, nextShown(0, text.length, ended))))
  const now = useRef({ text, ended })
  now.current = { text, ended }
  const settled = marks[0] === text.length
  useEffect(() => {
    if (settled) return
    const timer = setInterval(() => setMarks((was) => {
      const total = now.current.text.length
      const at = Math.min(was[was.length - 1]!, total)
      const next = [...was.slice(1).map((m) => Math.min(m, total)), safeCut(now.current.text, nextShown(at, total, now.current.ended))]
      progress.set(id, next[next.length - 1]!)
      return next
    }), TICK_MS)
    return () => clearInterval(timer)
  }, [id, settled, setMarks])
  useEffect(() => {
    if (!ended || (!settled && !still)) return
    progress.delete(id)
    onDone()
  }, [ended, settled, still, id, onDone])
  const shown = still ? text.length : marks[marks.length - 1]!
  if (!shown) return null
  const tail = still ? undefined : marks.slice(1).map((m, i) => m - marks[i]!)
  // Split into bubbles the same way as the finished answer, so nothing moves when the last word is in.
  const parts = splitBubbles(shown >= text.length && ended ? text : tidyPartial(text.slice(0, shown)))
  return parts.map((part, i) => part.trim() ? (
    <View key={i} style={box}><Markdown text={part} linkColor={linkColor} selectable={false} tail={i === parts.length - 1 ? tail : undefined} /></View>
  ) : null)
}
