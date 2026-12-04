/**
 * Links in bot replies, as on the PC: the site's logo on the left, the text in the bot's color, and a
 * link that stands alone on its line becomes a card with the page title. Logos come through the hub.
 */
import { memo, useEffect, useState } from 'react'
import { Linking, StyleSheet, Text, View } from 'react-native'
import { Image } from 'expo-image'
import * as WebBrowser from 'expo-web-browser'
import { hostOf, originOf } from '@shared/lib/links'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { useColors, themedStyles } from '../theme'
import { Icon } from './Icon'
import { PressScale } from './Motion'

export function openLink(href: string) {
  haptic('selection')
  void WebBrowser.openBrowserAsync(href)
    .catch(() => Linking.openURL(href).catch(() => {}))
}

/** The site's logo, or a globe when it has none (and in the demo). */
export const SiteIcon = memo(function SiteIcon({ href, size = 15, color: tint }: { href: string; size?: number; color?: string }) {
  const colors = useColors()
  const color = tint ?? colors.text3
  const origin = originOf(href)
  const src = origin ? hub.siteIcon(origin) : null
  const [failed, setFailed] = useState(false)
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {src && !failed
        ? <Image source={{ uri: src }} style={{ width: size, height: size, borderRadius: size * 0.22 }} contentFit="contain" onError={() => setFailed(true)} />
        : <Icon name="globe" size={Math.round(size * 0.9)} color={color} />}
    </View>
  )
})

interface Preview { title?: string; site?: string; error?: string }
const previews = new Map<string, Promise<Preview>>()
function unfurl(href: string): Promise<Preview> {
  if (!previews.has(href)) {
    if (previews.size >= 200) previews.delete(previews.keys().next().value!)
    previews.set(href, hub.rest<Preview>(`/api/unfurl?url=${encodeURIComponent(href)}`).catch(() => ({ error: 'x' })))
  }
  return previews.get(href)!
}

/** A link sent on its own: logo in a circle, page title in the bot's color, the site underneath. */
export function LinkCard({ href, label, color }: { href: string; label?: string; color: string }) {
  const s = useStyles()
  const [preview, setPreview] = useState<Preview | null>(null)
  useEffect(() => {
    let live = true
    if (!label) void unfurl(href).then((p) => { if (live) setPreview(p) })
    return () => { live = false }
  }, [href, label])
  const host = hostOf(href)
  return (
    <PressScale onPress={() => openLink(href)} style={s.card} scaleTo={0.97} accessibilityRole="link" accessibilityLabel={label || preview?.title || host}>
      <View style={s.logo}><SiteIcon href={href} size={20} /></View>
      <View style={s.text}>
        <Text style={[s.title, { color }]} numberOfLines={1}>{label || (!preview?.error && preview?.title) || host}</Text>
        <Text style={s.host} numberOfLines={1}>{host}</Text>
      </View>
    </PressScale>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, maxWidth: 300, minHeight: 60, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 19, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.bubbleBorder },
  logo: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  text: { flexShrink: 1, gap: 2 },
  title: { fontSize: 16, fontWeight: '600' },
  host: { fontSize: 13, color: colors.text3 },
}))
