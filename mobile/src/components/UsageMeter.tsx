/** The ChatGPT plan meter at the top of Home: a glass capsule with one slim bar per allowance window (Session,
 *  Weekly) and the fullest one's percent (smaller since 8 Dec 2026), then the paid API dollars of the last 7 days,
 *  the same number as Usage and costs' 7 days.
 *  Opens Usage and costs. Hidden when neither is known.
 *  Same logic as the PC's sidebar meter (@shared/lib/usage usageMeter). */
import { useEffect, useState } from 'react'
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native'
import { router } from 'expo-router'
import { METER_DAYS, onUsageKept, spendOf, subscriptionPath, usageMeter, USAGE_REFRESH_MS, type Subscription, type UsageTone } from '@shared/lib/usage'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { size, useColors, themedStyles } from '../theme'
import { Glass } from './Glass'

export function UsageMeter() {
  const conn = useGroove((s) => s.conn)
  const colors = useColors()
  const s = useStyles()
  const [subscription, setSubscription] = useState<Subscription>()
  const live = conn === 'open' || conn === 'demo'
  useEffect(() => {
    if (!live) return
    let active = true
    let loading = false
    const refresh = async () => {
      if (loading || AppState.currentState !== 'active') return
      loading = true
      const value = await hub.rest<Subscription>(subscriptionPath()).catch(() => undefined)
      if (active) setSubscription(value)
      loading = false
    }
    void refresh()
    const timer = setInterval(refresh, USAGE_REFRESH_MS)
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') void refresh() })
    return () => { active = false; clearInterval(timer); app.remove() }
  }, [live])
  // Usage and costs just got its 7 days: show that very number here too.
  useEffect(() => onUsageKept((days, u) => {
    if (days === METER_DAYS) setSubscription((s) => (s ? { ...s, spend: spendOf(u) } : s))
  }), [])
  const meter = usageMeter(live ? subscription : undefined)
  if (!meter) return null
  const fill = (tone: UsageTone) => (tone === 'full' ? colors.danger : tone === 'high' ? colors.warn : colors.text)
  return (
    <Pressable onPress={() => { haptic('selection'); router.push('/usage') }} accessibilityRole="button"
      accessibilityLabel={`Usage and costs. ${meter.label}`} hitSlop={4}
      style={({ pressed }) => pressed && { transform: [{ scale: 0.96 }] }}>
      <Glass interactive style={s.capsule}>
        {meter.percent !== null && (
          <View style={s.plan}>
            <View style={s.bars}>
              {meter.windows.map((w) => (
                <View key={w.label} style={[s.track, { backgroundColor: colors.text2 + '38' }]}>
                  <View style={[s.fill, { width: `${Math.max(w.percent, 4)}%`, backgroundColor: fill(w.tone) }]} />
                </View>
              ))}
            </View>
            <Text style={[s.num, { color: meter.tone === 'ok' ? colors.text2 : fill(meter.tone) }]}>{meter.percent}%</Text>
          </View>
        )}
        {meter.percent !== null && meter.spend && <View style={[s.divider, { backgroundColor: colors.text2 + '48' }]} />}
        {meter.spend && <Text style={[s.spend, { color: colors.text }]}>{meter.spend.display}</Text>}
      </Glass>
    </Pressable>
  )
}

const useStyles = themedStyles(() => StyleSheet.create({
  capsule: {
    height: size.button, borderRadius: size.button / 2, paddingLeft: 14, paddingRight: 16,
    flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  // The plan part is smaller since 8 Dec 2026, with this week's API dollars beside it.
  plan: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bars: { width: 26, gap: 3 },
  track: { height: 3, borderRadius: 1.5, overflow: 'hidden' },
  fill: { height: 3, borderRadius: 1.5 },
  num: { fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  divider: { width: StyleSheet.hairlineWidth * 2, height: 16, borderRadius: 1 },
  spend: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
}))
