/**
 * The conversation between two bots, as a full page like Grok Bot's: back, the two bots' faces in a glass pill,
 * the time, each message with its sender's name above and face beside it, and a Read-only pill at the bottom.
 * Opened from "Messaged X" / "Message from X" in a chat. `by` is the bot that started the exchange, so
 * Coordinator messaging Example-Specialist and Example-Specialist messaging Coordinator are two separate conversations.
 */
import { useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { FlashList } from '@shopify/flash-list'
import { router, useLocalSearchParams } from 'expo-router'
import { LinearGradient } from 'expo-linear-gradient'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { relayLines } from '@shared/lib/relay'
import { findBot } from '@shared/lib/agents'
import { timeLabel } from '@shared/lib/chat'
import { useGroove } from '../lib/store'
import { Avatar } from '../components/Avatar'
import { Glass } from '../components/Glass'
import { GlassButton } from '../components/GlassButton'
import { Icon } from '../components/Icon'
import { Markdown } from '../components/Markdown'
import { size, useColors, themedStyles } from '../theme'

const GAP_S = 30 * 60
const FROM_BOTTOM = { startRenderingFromBottom: true, autoscrollToBottomThreshold: 0.2 }
const Gap = () => <View style={{ height: 10 }} />

export default function Relay() {
  const colors = useColors()
  const s = useStyles()
  const { a, b, by } = useLocalSearchParams<{ a: string; b: string; by?: string }>()
  const insets = useSafeAreaInsets()
  const bots = useGroove((s) => s.bots)
  const chats = useGroove((s) => s.chats)
  const lines = useMemo(() => relayLines(a, b, chats, by || undefined), [a, b, by, chats])
  const bot = (p: string) => findBot(bots, p)
  const name = (p: string) => bot(p)?.name ?? p
  const first = by || a
  const second = first === a ? b : a
  const head = insets.top + 6 + size.button + 12
  const one = bot(first)
  const two = bot(second)

  return (
    <View style={s.screen}>
      {/* Opens at the newest message; older rows are drawn as you scroll up, as in a bot chat. */}
      <FlashList style={s.list} data={lines} keyExtractor={(l) => l.id} showsVerticalScrollIndicator={false}
        maintainVisibleContentPosition={FROM_BOTTOM}
        contentContainerStyle={{ paddingHorizontal: 12, paddingTop: head + 22, paddingBottom: insets.bottom + 84 }}
        ItemSeparatorComponent={Gap}
        ListEmptyComponent={<Text style={s.empty}>No messages between {name(first)} and {name(second)} yet.</Text>}
        renderItem={({ item: l, index }) => {
          const who = bot(l.from)
          const prev = lines[index - 1]
          const showTime = !!l.ts && (!prev?.ts || l.ts - prev.ts > GAP_S)
          return (
            <View key={l.id}>
              {showTime && <Text style={s.time}>{timeLabel(l.ts!)}</Text>}
              <Text style={s.name}>{name(l.from)}</Text>
              <View style={s.msg}>
                <View style={s.face}>{who ? <Avatar bot={who} size={20} /> : null}</View>
                <View style={s.bubble}><Markdown text={l.text} /></View>
              </View>
            </View>
          )
        }} />

      <LinearGradient colors={[colors.bg, colors.bg + 'f0', colors.bg + '00']} locations={[0, 0.6, 1]} style={[s.fade, { height: head + 20 }]} pointerEvents="none" />
      <View style={[s.head, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
        <GlassButton icon="chevron.left" label="Back" onPress={() => router.back()} />
        <View style={s.headCenter} pointerEvents="none" accessible accessibilityLabel={`${name(first)} and ${name(second)}`}>
          <Glass style={s.pill}>
            {/* Side by side, same size, no outline: the faces are different shapes, so overlapping them
                needed a ring that showed as an outline over one bot (Owner, 7 Dec 2026). */}
            {one ? <View style={s.face2}><Avatar bot={one} size={28} /></View> : null}
            {two ? <View style={s.face2}><Avatar bot={two} size={28} /></View> : null}
          </Glass>
        </View>
        <View style={{ width: size.button }} />
      </View>

      <View style={[s.foot, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]} pointerEvents="none">
        <Glass style={s.readOnly}>
          <Icon name="lock" size={13} color={colors.text2} />
          <Text style={s.readOnlyText}>Read-only</Text>
        </Glass>
      </View>
    </View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  list: { flex: 1 },
  empty: { color: colors.text4, fontSize: 15, textAlign: 'center', marginBottom: 40 },
  time: { color: colors.text3, fontSize: 13, textAlign: 'center', marginTop: 8, marginBottom: 12 },
  name: { color: colors.text3, fontSize: 13, marginLeft: 40, marginBottom: 4 },
  msg: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  face: { width: 22, alignItems: 'center', paddingBottom: 2 },
  bubble: { flexShrink: 1, maxWidth: '86%', borderRadius: 20, backgroundColor: colors.bubbleTop, borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.bubbleBorder, paddingHorizontal: 14, paddingVertical: 10 },
  fade: { position: 'absolute', top: 0, left: 0, right: 0 },
  head: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: size.edge },
  headCenter: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: size.pill, borderRadius: size.pill / 2, paddingHorizontal: 12 },
  face2: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  foot: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center' },
  readOnly: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, borderRadius: 20, paddingHorizontal: 16 },
  readOnlyText: { color: colors.text2, fontSize: 15, fontWeight: '500' },
}))
