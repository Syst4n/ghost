/**
 * "Pay-per-use cap · − $1.00 a day +" with today's spend as a bar (KHA-124, approved preview "6b-settings-iphone").
 * Only for bots on a pay-per-use model (OpenRouter, API keys); a subscription such as Codex gets no cap. At the cap the
 * bot stops and asks you; it never drops to a weaker model.
 */
import { useEffect, useState } from 'react'
import { Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native'
import type { Bot } from '@shared/types'
import { haptic } from '../lib/haptics'
import { FREE_PROVIDERS, loadCaps, saveCap, type Caps } from '../lib/router'
import { Icon } from './Icon'
import { themedStyles, useColors } from '../theme'

const STEP = 0.5
const FIRST_CAP = 1

export const isPayPerUse = (bot: Pick<Bot, 'model'>) => !!bot.model?.provider && !FREE_PROVIDERS.has(bot.model.provider)

/** Today's caps and spend for every bot, loaded once per screen. */
export function useCaps(): [Caps, (c: Caps) => void] {
  const [caps, setCaps] = useState<Caps>({ caps: {}, spentToday: {} })
  useEffect(() => { void loadCaps().then(setCaps).catch(() => {}) }, [])
  return [caps, setCaps]
}

export function CapCard({ bot, caps, onCaps, compact = false }: { bot: Bot; caps: Caps; onCaps: (c: Caps) => void; compact?: boolean }) {
  const s = useStyles()
  const colors = useColors()
  const provider = bot.model?.provider ?? ''
  const cap = caps.caps[bot.profile]
  const spent = caps.spentToday[bot.profile] ?? 0
  const first = bot.name.split(/\s+/)[0]
  const set = (dollars: number | null) => {
    haptic('selection')
    const before = caps
    onCaps({ ...caps, caps: dollars === null ? Object.fromEntries(Object.entries(caps.caps).filter(([p]) => p !== bot.profile)) : { ...caps.caps, [bot.profile]: dollars } })
    saveCap(bot.profile, dollars).then(onCaps).catch((e: Error) => { onCaps(before); Alert.alert('Not saved', e.message) })
  }
  if (!isPayPerUse(bot)) {
    return (
      <View style={s.card}>
        <Text style={s.title}>Pay-per-use cap</Text>
        <Text style={s.note}>{provider === 'openai-codex' ? 'Codex is a subscription: no cap here. Its use is on the Usage screen.' : 'This model is free or a subscription: no cap.'}</Text>
      </View>
    )
  }
  const on = cap !== undefined
  const shown = cap ?? FIRST_CAP
  const used = on && cap ? Math.min(1, spent / cap) : 0
  return (
    <View style={s.card}>
      <View style={s.top}>
        <Text style={[s.title, { flex: 1 }]}>{compact ? first : 'Pay-per-use cap'}</Text>
        <Pressable disabled={!on || shown <= STEP} onPress={() => set(Math.max(STEP, shown - STEP))} style={s.step} hitSlop={6}
          accessibilityRole="button" accessibilityLabel={`Lower ${first}'s cap`}>
          <Icon name="minus" size={13} color={on ? colors.text : colors.text4} />
        </Pressable>
        <Text style={[s.amount, !on && { color: colors.text4 }]}>${shown.toFixed(2)} a day</Text>
        <Pressable disabled={!on} onPress={() => set(shown + STEP)} style={s.step} hitSlop={6}
          accessibilityRole="button" accessibilityLabel={`Raise ${first}'s cap`}>
          <Icon name="plus" size={13} color={on ? colors.text : colors.text4} />
        </Pressable>
      </View>
      <View style={s.track}><View style={[s.fill, { width: `${Math.round(used * 100)}%`, backgroundColor: used >= 0.8 ? colors.warn : colors.success }]} /></View>
      <Text style={s.note}>${spent.toFixed(2)} spent today on {provider}. {compact ? '' : `Subscription use is not counted. A notice at 80%; at the cap ${first} pauses and asks you.`}</Text>
      <View style={s.switchRow}>
        <Text style={s.switchText}>Cap on</Text>
        <Switch value={on} onValueChange={(next) => set(next ? FIRST_CAP : null)} accessibilityLabel={`${first}'s cap`} />
      </View>
    </View>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  card: { backgroundColor: colors.group, borderRadius: 24, padding: 18, gap: 12 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { color: colors.text, fontSize: 17, fontWeight: '600' },
  step: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.control },
  amount: { color: colors.text, fontSize: 17, fontVariant: ['tabular-nums'] },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.control, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  note: { color: colors.text3, fontSize: 13.5, lineHeight: 19 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.groupLine, paddingTop: 12 },
  switchText: { color: colors.text, fontSize: 16 },
}))
