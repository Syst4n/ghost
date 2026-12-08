/**
 * "Needs your OK" on the iPhone: every bot's action waiting for Owner (send, post, pay, buy, delete). In that bot's
 * chat the card sits at the end of the conversation; on every other screen it floats at the top. Approve lets it run
 * this once, Deny stops it. "Always allow" lives in Settings › Approval Rules.
 */
import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Animated, { FadeInUp, FadeOutRight, LinearTransition } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { approvalAge, approvalBadge, approvalHeadline, type PendingApproval } from '@shared/lib/approvals'
import { useApprovals } from '../lib/approvals'
import { openChatFromLink } from '../lib/openFromLink'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { font, themedStyles, useColors } from '../theme'
import { Avatar } from './Avatar'
import { Icon } from './Icon'

const SHOWN = 2

export function ApprovalTray() {
  const all = useApprovals((st) => st.list)
  const open = useGroove((st) => st.open)
  const list = all.filter((a) => a.profile !== open)
  const insets = useSafeAreaInsets()
  const s = useStyles()
  if (!list.length) return null
  return (
    <View pointerEvents="box-none" style={[s.tray, { top: insets.top + 6 }]}>
      {list.slice(0, SHOWN).map((item) => (
        <Animated.View key={item.id} entering={FadeInUp.duration(220)} exiting={FadeOutRight.duration(180)} layout={LinearTransition}>
          <ApprovalCard item={item} />
        </Animated.View>
      ))}
      {list.length > SHOWN && <Text style={s.more}>{list.length - SHOWN} more waiting</Text>}
    </View>
  )
}

/** This bot's waiting actions, at the end of its chat. */
export function ChatApprovals({ profile }: { profile: string }) {
  const all = useApprovals((st) => st.list)
  const s = useStyles()
  const list = all.filter((a) => a.profile === profile)
  if (!list.length) return null
  return (
    <View style={s.inChat}>
      {list.map((item) => <ApprovalCard key={item.id} item={item} />)}
    </View>
  )
}

function ApprovalCard({ item }: { item: PendingApproval }) {
  const colors = useColors()
  const s = useStyles()
  const bot = useGroove((st) => st.bots.find((b) => b.profile === item.profile))
  const busy = useApprovals((st) => st.busy[item.id])
  const decide = useApprovals((st) => st.decide)
  const [open, setOpen] = useState(false)
  const name = bot?.name ?? item.profile
  const danger = item.kind === 'buy' || item.kind === 'delete'
  const answer = (choice: 'once' | 'deny') => {
    haptic(choice === 'once' ? 'success' : 'selection')
    void decide(item.id, choice)
  }
  return (
    <View style={s.card} accessibilityRole="alert" accessibilityLabel={approvalHeadline(name, item)}>
      <View style={s.top}>
        <Pressable onPress={() => openChatFromLink(item.profile)} accessibilityLabel={`Open ${name}`} hitSlop={6}>
          {bot ? <Avatar bot={bot} size={36} /> : <View style={s.dot} />}
        </Pressable>
        <View style={s.text}>
          <View style={s.meta}>
            <Text style={[s.badge, danger && s.badgeDanger]}>{approvalBadge(item.kind)}</Text>
            <Text style={s.metaText}>Needs your OK · {approvalAge(item.ts)}</Text>
          </View>
          <Text style={s.headline}>{approvalHeadline(name, item)}</Text>
          {!!item.rule && <Text style={s.rule}>Your rule: “{item.rule}”</Text>}
          {!!item.detail && (
            <Pressable onPress={() => setOpen(!open)} hitSlop={6} style={s.moreBtn}>
              <Icon name={open ? 'chevron.up' : 'chevron.down'} size={11} color={colors.text2} />
              <Text style={s.moreText}>{open ? 'Hide the exact step' : 'Show the exact step'}</Text>
            </Pressable>
          )}
          {open && <Text style={s.detail} selectable>{item.detail}</Text>}
        </View>
      </View>
      <View style={s.actions}>
        <Pressable disabled={!!busy} onPress={() => answer('deny')} style={({ pressed }) => [s.btn, s.deny, (pressed || busy) && s.dim]}>
          <Icon name="xmark" size={13} color={colors.danger} />
          <Text style={[s.btnText, { color: colors.danger }]}>{busy === 'deny' ? 'Denying…' : 'Deny'}</Text>
        </Pressable>
        <Pressable disabled={!!busy} onPress={() => answer('once')} style={({ pressed }) => [s.btn, s.approve, (pressed || busy) && s.dim]}>
          <Icon name="checkmark" size={13} color={colors.onPrimary} />
          <Text style={[s.btnText, { color: colors.onPrimary }]}>{busy === 'once' ? 'Approving…' : 'Approve'}</Text>
        </Pressable>
      </View>
    </View>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  tray: { position: 'absolute', left: 10, right: 10, gap: 8, zIndex: 50 },
  inChat: { gap: 8, paddingHorizontal: 12, paddingVertical: 6 },
  card: {
    padding: 12, borderRadius: 22, backgroundColor: colors.glass, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassLine,
    shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 8 },
  },
  top: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  dot: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.surface2 },
  text: { flex: 1, minWidth: 0 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badge: { overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 1, borderRadius: 9, fontFamily: font.semibold, fontSize: 12, color: colors.warn, backgroundColor: 'rgba(245,165,36,0.16)' },
  badgeDanger: { color: colors.danger, backgroundColor: 'rgba(255,92,99,0.16)' },
  metaText: { fontFamily: font.text, fontSize: 12, color: colors.text3 },
  headline: { marginTop: 3, fontFamily: font.semibold, fontSize: 16, lineHeight: 21, color: colors.text },
  rule: { marginTop: 3, fontFamily: font.text, fontSize: 13, color: colors.text2 },
  moreBtn: { marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 4 },
  moreText: { fontFamily: font.text, fontSize: 13, color: colors.text2 },
  detail: { marginTop: 6, padding: 8, borderRadius: 8, backgroundColor: colors.surface2, fontFamily: font.mono, fontSize: 11, lineHeight: 16, color: colors.code },
  actions: { marginTop: 10, flexDirection: 'row', gap: 8 },
  btn: { flex: 1, height: 42, borderRadius: 21, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  deny: { backgroundColor: colors.control },
  approve: { backgroundColor: colors.text },
  dim: { opacity: 0.6 },
  btnText: { fontFamily: font.semibold, fontSize: 16 },
  more: { alignSelf: 'flex-end', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, overflow: 'hidden', fontFamily: font.text, fontSize: 12, color: colors.text2, backgroundColor: colors.glass },
}))
