/** The ChatGPT plan meter at the top of the Bots page, drawn like the Mac's sidebar circle (Contributor, 18 Dec 2026): a
 *  ring split in two, the top half filling with the 5-hour window and the bottom half with the weekly one, each from
 *  the left, and our ghost in the middle. Opens Usage and costs. Hidden while the plan's use isn't known.
 *  Same logic as the Mac's meter (@shared/lib/usage usageMeter, meterHalves). */
import { useEffect, useState } from 'react'
import { AppState, Pressable, StyleSheet } from 'react-native'
import Svg, { G, Path } from 'react-native-svg'
import { GHOST_PATH } from '@shared/lib/ghostLogo'
import { router } from 'expo-router'
import { METER_DAYS, meterHalves, onUsageKept, spendOf, subscriptionPath, usageMeter, USAGE_REFRESH_MS, type MeterWindow, type Subscription, type UsageTone } from '@shared/lib/usage'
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
  if (meter.percent === null) return null
  const halves = meterHalves(meter)
  const half = (d: string, w?: MeterWindow) => (
    <G key={d}>
      <Path d={d} fill="none" stroke={fill(w?.tone ?? 'ok')} opacity={0.25} strokeWidth={2.4} strokeLinecap="round" />
      {w?.percent ? <Path d={d} fill="none" stroke={fill(w.tone)} strokeWidth={2.4} strokeLinecap="round"
        strokeDasharray={`${(Math.min(w.percent, 100) / 100) * ARC_LEN} ${ARC_LEN}`} /> : null}
    </G>
  )
  return (
    <Pressable onPress={() => { haptic('selection'); router.push('/usage') }} accessibilityRole="button"
      accessibilityLabel={`Usage and costs. ${meter.label}`} hitSlop={8}
      style={({ pressed }) => pressed && { transform: [{ scale: 0.96 }] }}>
      <Glass interactive style={s.circle}>
        <Svg width={26} height={26} viewBox="0 0 24 24">
          {half(TOP_ARC, halves.top)}
          {half(BOTTOM_ARC, halves.bottom)}
          {/* The ghost centred in the ring (Contributor, 18 Dec 2026: it sat off-centre). A nested Svg's x / y can be dropped
              on iOS, which left it in the corner; a plain transform places it the same as on the Mac. */}
          <G transform={`translate(${GHOST_AT} ${GHOST_AT}) scale(${GHOST_SIDE / 512})`}>
            <Path d={GHOST_PATH} fill={colors.text} fillRule="evenodd" />
          </G>
        </Svg>
      </Glass>
    </Pressable>
  )
}

// The Mac's two half-circles (r 9 around 12,12, a small gap at 3 and 9 o'clock), both drawn from the left.
const TOP_ARC = 'M3.27 9.82 A9 9 0 0 1 20.73 9.82'
const BOTTOM_ARC = 'M3.27 14.18 A9 9 0 0 0 20.73 14.18'
// The ghost inside the ring: 13 of the meter's 24 units, centred on 12,12.
const GHOST_SIDE = 13
const GHOST_AT = 12 - GHOST_SIDE / 2
// Length of one half arc (angle 2 * acos(2.18 / 9) on r 9): react-native-svg has no pathLength, so the dash is in units.
const ARC_LEN = 9 * 2 * Math.acos(2.18 / 9)

const useStyles = themedStyles(() => StyleSheet.create({
  circle: { width: size.inner, height: size.inner, borderRadius: size.inner / 2, alignItems: 'center', justifyContent: 'center' },
}))
