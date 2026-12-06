import { useEffect, useState } from 'react'
import { AppState, Pressable } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'
import { router } from 'expo-router'
import { subscriptionPath, usageIndicator, USAGE_REFRESH_MS, type Subscription } from '@shared/lib/usage'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { size, useColors } from '../theme'
import { Glass } from './Glass'

export function UsageButton() {
  const conn = useGroove((s) => s.conn)
  const colors = useColors()
  const [subscription, setSubscription] = useState<Subscription>()
  useEffect(() => {
    if (conn !== 'open') return
    let active = true
    let loading = false
    const refresh = async () => {
      if (loading || AppState.currentState !== 'active') return
      loading = true
      const value = await hub.rest<Subscription>(subscriptionPath).catch(() => undefined)
      if (active) setSubscription(value)
      loading = false
    }
    void refresh()
    const timer = setInterval(refresh, USAGE_REFRESH_MS)
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') void refresh() })
    return () => { active = false; clearInterval(timer); app.remove() }
  }, [conn])
  const { percent, label } = usageIndicator(conn === 'open' ? subscription : undefined)
  const length = 2 * Math.PI * 9
  return <Pressable onPress={() => router.push('/usage')} accessibilityRole="button" accessibilityLabel={`Usage and costs. ${label}`}>
    <Glass interactive style={{ width: size.dock, height: size.dock, borderRadius: size.dock / 2, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={24} height={24} viewBox="0 0 24 24" accessibilityElementsHidden>
        <Circle cx={12} cy={12} r={9} fill="none" stroke={colors.text2} opacity={0.25} strokeWidth={2} />
        {percent !== null && percent > 0 && <Circle cx={12} cy={12} r={9} fill="none" stroke={colors.text}
          strokeWidth={2} strokeDasharray={[length * percent / 100, length]} transform="rotate(-90 12 12)" strokeLinecap="round" />}
        <Path d="m12 8 4 4-4 4-4-4z" fill={colors.text} />
      </Svg>
    </Glass>
  </Pressable>
}
