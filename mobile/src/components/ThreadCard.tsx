/**
 * A thread's card in its bot's own chat, where the thread began (KHA-85). Owner, 10 Dec 2026: a thread started on
 * the phone opened inside the bot's chat, but going to the bot's chat yourself didn't show it. The Mac and PC
 * already showed these cards (KHA-74, app/src/components/ThreadParts.tsx); this is the phone's.
 */
import { useEffect } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { router } from 'expo-router'
import { plain } from '@shared/lib/chat'
import { taskStatusText, threadTaskOf } from '@shared/lib/tasks'
import { loadChat, useGroove } from '../lib/store'
import { threadKey, type Thread } from '../lib/threads'
import { haptic } from '../lib/haptics'
import { Icon } from './Icon'
import { themedStyles, useColors } from '../theme'

export function ThreadCard({ profile, thread }: { profile: string; thread: Thread }) {
  const s = useStyles()
  const colors = useColors()
  const key = threadKey(profile, thread.id)
  const chat = useGroove((st) => st.chats[key])
  useEffect(() => { if (!useGroove.getState().chats[key]) void loadChat(key) }, [key])
  const task = threadTaskOf({ key, title: thread.title, created: thread.created, done: thread.done }, chat)
  const messages = chat?.items.filter((i) => i.kind === 'user' || (i.kind === 'assistant' && !i.interim && !i.streaming)).length ?? 0
  const answer = task.answer ? plain(task.answer).replace(/\s+/g, ' ').trim() : ''
  const waits = task.state === 'approval' || task.state === 'question'
  const open = () => {
    haptic('selection')
    useGroove.getState().openChat(key)
    router.push({ pathname: '/chat/[profile]', params: { profile: key } })
  }
  return (
    <Pressable onPress={open} style={({ pressed }) => [s.card, pressed && s.pressed]} accessibilityRole="button"
      accessibilityLabel={`Open thread: ${thread.title}, ${taskStatusText(task)}`}>
      <View style={s.top}>
        <Icon name="bubble.left.and.bubble.right" size={12} color={colors.text3} />
        <Text style={s.kind}>Thread</Text>
        <Text style={[s.state, waits && { color: colors.warn }]} numberOfLines={1}>{taskStatusText(task)}</Text>
      </View>
      <Text style={s.title} numberOfLines={2}>{thread.title}</Text>
      {!!answer && <Text style={s.answer} numberOfLines={2}>{answer}</Text>}
      <View style={s.foot}>
        <Text style={s.footText}>{messages ? `${messages} ${messages === 1 ? 'message' : 'messages'}` : 'Open'}</Text>
        <Icon name="chevron.right" size={11} color={colors.text4} />
      </View>
    </Pressable>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 12, gap: 5, marginVertical: 6,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong },
  pressed: { opacity: 0.7 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  kind: { color: colors.text3, fontSize: 12, fontWeight: '600', flex: 1 },
  state: { color: colors.text3, fontSize: 12 },
  title: { color: colors.text, fontSize: 15, fontWeight: '600' },
  answer: { color: colors.text2, fontSize: 14, lineHeight: 19 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  footText: { color: colors.text4, fontSize: 12 },
}))
