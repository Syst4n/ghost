/** The ChatGPT plan meter at the top of the Bots page: a small glass capsule with one slim bar per allowance window
 *  (Session, Weekly), nothing else. Opens Usage and costs. Hidden while the plan's use isn't known.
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
  // Only the bars (Contributor, 9 Dec 2026: "only the lines, not the spending and percentages; keep it simple").
  // The numbers are one tap away in Usage and costs.
  if (meter.percent === null) return null
  return (
    <Pressable onPress={() => { haptic('selection'); router.push('/usage') }} accessibilityRole="button"
      accessibilityLabel={`Usage and costs. ${meter.label}`} hitSlop={8}
      style={({ pressed }) => pressed && { transform: [{ scale: 0.96 }] }}>
      <Glass interactive style={s.capsule}>
        <View style={s.bars}>
          {meter.windows.map((w) => (
            <View key={w.label} style={[s.track, { backgroundColor: colors.text2 + '38' }]}>
              <View style={[s.fill, { width: `${Math.max(w.percent, 4)}%`, backgroundColor: fill(w.tone) }]} />
            </View>
          ))}
        </View>
      </Glass>
    </Pressable>
  )
}

const useStyles = themedStyles(() => StyleSheet.create({
  capsule: { height: size.inner, borderRadius: size.inner / 2, paddingHorizontal: 14, justifyContent: 'center' },
  bars: { width: 44, gap: 4 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2 },
}))
