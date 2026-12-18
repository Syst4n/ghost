/**
 * "Watch" on a working bot's status line (KHA-114): shows while its browser is open and opens the live view of it,
 * look-only, so the bot keeps working. The bots' Chrome runs without a window, so this is where it shows.
 */
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { router } from 'expo-router'
import type { TakeoverStatus } from '@shared/lib/takeover'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { Icon } from './Icon'
import { font, useColors, themedStyles } from '../theme'

const WATCH_POLL_MS = 3000

export function WatchChip({ profile }: { profile: string }) {
  const colors = useColors()
  const s = useStyles()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let alive = true
    const look = () => hub.rest<TakeoverStatus>(`/api/takeover/status?profile=${encodeURIComponent(profile)}`)
      .then((st) => { if (alive) setOpen(!!(st.watch ?? st.open)) }, () => { if (alive) setOpen(false) })
    void look()
    const timer = setInterval(() => void look(), WATCH_POLL_MS)
    return () => { alive = false; clearInterval(timer) }
  }, [profile])
  if (!open) return null
  return (
    <Pressable style={({ pressed }) => [s.chip, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel="Watch the bot's browser"
      onPress={() => { haptic('selection'); router.push({ pathname: '/takeover', params: { profile, watch: '1' } }) }}>
      <Icon name="eye" size={13} color={colors.text2} />
      <Text style={s.text}>Watch</Text>
    </Pressable>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 28, paddingHorizontal: 12, borderRadius: 14, backgroundColor: colors.control, alignSelf: 'flex-start' },
  text: { color: colors.text2, fontSize: 13, fontFamily: font.medium, fontWeight: '500' },
}))
