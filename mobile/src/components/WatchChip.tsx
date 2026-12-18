/**
 * The bot's browser, live, in the chat (KHA-114). While a working bot's browser is open, a small preview of its page
 * sits under the status line and refreshes every two seconds; tapping it opens the full-screen viewer (watch only,
 * the bot keeps working; Take over there lays the page out at phone size). The bots' Chrome runs without a window, so
 * this is where it shows.
 */
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { router } from 'expo-router'
import { Image } from 'expo-image'
import { takeoverPreviewPath, type TakeoverStatus } from '@shared/lib/takeover'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { Icon } from './Icon'
import { font, themedStyles } from '../theme'

const WATCH_POLL_MS = 3000
const PREVIEW_MS = 2000

export function WatchChip({ profile }: { profile: string }) {
  const s = useStyles()
  const [open, setOpen] = useState(false)
  // Two layers: the picture on show, and the next one loading under it, so the preview never flashes empty.
  const [shown, setShown] = useState('')
  const [next, setNext] = useState('')
  useEffect(() => {
    if (hub.demo) return
    let alive = true
    const look = () => hub.rest<TakeoverStatus>(`/api/takeover/status?profile=${encodeURIComponent(profile)}`)
      .then((st) => { if (alive) setOpen(!!(st.watch ?? st.open)) }, () => { if (alive) setOpen(false) })
    void look()
    const timer = setInterval(() => void look(), WATCH_POLL_MS)
    return () => { alive = false; clearInterval(timer) }
  }, [profile])
  useEffect(() => {
    if (!open) { setShown(''); setNext(''); return }
    const load = () => setNext(`${hub.media(takeoverPreviewPath(profile))}&t=${Date.now()}`)
    load()
    const timer = setInterval(load, PREVIEW_MS)
    return () => clearInterval(timer)
  }, [open, profile])
  if (!open) return null
  return (
    <Pressable style={({ pressed }) => [s.card, pressed && { opacity: 0.8 }]} accessibilityRole="button"
      accessibilityLabel="The bot's browser, live. Open it full screen"
      onPress={() => { haptic('selection'); router.push({ pathname: '/takeover', params: { profile, watch: '1' } }) }}>
      {shown ? <Image source={{ uri: shown }} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" transition={0} cachePolicy="none" /> : null}
      {next && next !== shown ? (
        <Image source={{ uri: next }} style={[StyleSheet.absoluteFill, { opacity: 0 }]} transition={0} cachePolicy="none"
          onLoad={() => setShown(next)} />
      ) : null}
      {!shown && <Text style={s.wait}>Opening the browser…</Text>}
      <View style={s.badge}>
        <View style={s.dot} />
        <Text style={s.badgeText}>Live</Text>
      </View>
      <View style={s.expand}>
        <Icon name="arrow.up.left.and.arrow.down.right" size={12} color="#fff" />
      </View>
    </Pressable>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  card: { width: 220, aspectRatio: 16 / 10, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.bgDeep,
    alignItems: 'center', justifyContent: 'center', marginTop: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.control },
  wait: { color: colors.text4, fontSize: 12, fontFamily: font.text },
  badge: { position: 'absolute', left: 8, top: 8, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, height: 20,
    borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.6)' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#ff453a' },
  badgeText: { color: '#fff', fontSize: 11, fontFamily: font.medium, fontWeight: '500' },
  expand: { position: 'absolute', right: 8, bottom: 8, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center', justifyContent: 'center' },
}))
