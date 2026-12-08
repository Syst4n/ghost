/** A saved card drawn as a real card in the Vault (same look as the PC): colour, bank, chip, the last 4 digits, the
 *  name on the card, the expiry and the network's mark. Built only from what the hub shows (never the number). */
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { LinearGradient } from 'expo-linear-gradient'
import { Image } from 'expo-image'
import { bankName, bankSite, cardColor, cardExpired, cardExpiry, cardTitle, type VaultItem } from '@shared/lib/vault'
import { hub } from '../lib/hub'
import { font } from '../theme'

const iconUrl = (origin: string) => hub.media(`/api/site-icon?origin=${encodeURIComponent(origin)}`)

/** The network's mark, drawn (no logo files): Visa's italic word, Mastercard's two circles, Amex's box. */
export function NetworkMark({ brand, size = 1 }: { brand?: string; size?: number }) {
  if (brand === 'Mastercard' || brand === 'Maestro') {
    const d = 24 * size
    return (
      <View style={{ flexDirection: 'row' }} accessibilityLabel={brand}>
        <View style={{ width: d, height: d, borderRadius: d / 2, backgroundColor: '#eb001b' }} />
        <View style={{ width: d, height: d, borderRadius: d / 2, backgroundColor: brand === 'Maestro' ? '#00a2e5' : '#f79e1b', marginLeft: -d * 0.38, opacity: 0.92 }} />
      </View>
    )
  }
  if (brand === 'Visa') return <Text style={[s.visa, { fontSize: 22 * size }]}>VISA</Text>
  if (brand === 'American Express') return <View style={s.amex}><Text style={[s.amexText, { fontSize: 11 * size }]}>AMEX</Text></View>
  return <Text style={[s.other, { fontSize: 13 * size }]}>{brand && brand !== 'Card' ? brand : ''}</Text>
}

export function CardFace({ item, style }: { item: VaultItem; style?: StyleProp<ViewStyle> }) {
  const bg = cardColor(item)
  const site = bankSite(item.bank)
  const bank = bankName(item.bank)
  const title = cardTitle(item)
  const exp = cardExpiry(item)
  const expired = cardExpired(item)
  return (
    <View style={[s.card, { backgroundColor: bg }, style]} accessibilityLabel={`${title}, ${item.brand ?? 'card'}${item.last4 ? ` ending ${item.last4}` : ''}`}>
      <LinearGradient colors={['rgba(255,255,255,0.22)', 'rgba(255,255,255,0)', 'rgba(0,0,0,0.28)']} locations={[0, 0.45, 1]}
        start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <View style={[s.ring, s.ringA]} pointerEvents="none" />
      <View style={[s.ring, s.ringB]} pointerEvents="none" />
      <View style={s.top}>
        {site ? <Image source={{ uri: iconUrl(site) }} style={s.bankLogo} contentFit="contain" transition={120} /> : null}
        <Text style={s.bank} numberOfLines={1}>{bank || title}</Text>
        {expired ? <Text style={s.expired}>Expired</Text> : null}
      </View>
      <View style={s.chip} />
      <Text style={s.number} numberOfLines={1}>{'••••  ••••  ••••  '}{item.last4 ?? '••••'}</Text>
      <View style={s.bottom}>
        <View style={{ flex: 1, minWidth: 0 }}>
          {bank && title !== bank ? <Text style={s.small} numberOfLines={1}>{title}</Text> : null}
          <Text style={s.holder} numberOfLines={1}>{(item.cardholder_name || ' ').toUpperCase()}</Text>
        </View>
        {exp ? (
          <View style={s.expBox}>
            <Text style={s.small}>VALID THRU</Text>
            <Text style={s.exp}>{exp}</Text>
          </View>
        ) : null}
        <View style={s.mark}><NetworkMark brand={item.brand} /></View>
      </View>
    </View>
  )
}

const s = StyleSheet.create({
  card: { width: '100%', aspectRatio: 1.586, borderRadius: 18, overflow: 'hidden', padding: 18, justifyContent: 'space-between',
    shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
  ring: { position: 'absolute', borderRadius: 999, borderWidth: 34, borderColor: 'rgba(255,255,255,0.05)' },
  ringA: { width: 260, height: 260, right: -110, top: -120 },
  ringB: { width: 200, height: 200, left: -90, bottom: -120 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bankLogo: { width: 22, height: 22, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.9)' },
  bank: { flex: 1, color: '#fff', fontSize: 16, fontFamily: font.semibold },
  expired: { color: '#fff', fontSize: 11, fontFamily: font.semibold, backgroundColor: 'rgba(179,38,30,0.9)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, overflow: 'hidden' },
  chip: { width: 40, height: 30, borderRadius: 6, backgroundColor: '#d8b96a', borderWidth: 1, borderColor: 'rgba(0,0,0,0.15)' },
  number: { color: '#fff', fontSize: 19, letterSpacing: 1.5, fontFamily: font.mono },
  bottom: { flexDirection: 'row', alignItems: 'flex-end', gap: 14 },
  small: { color: 'rgba(255,255,255,0.7)', fontSize: 9, letterSpacing: 0.6, fontFamily: font.medium },
  holder: { color: '#fff', fontSize: 13, letterSpacing: 0.8, fontFamily: font.medium, marginTop: 2 },
  expBox: { alignItems: 'flex-start' },
  exp: { color: '#fff', fontSize: 13, fontFamily: font.mono, marginTop: 2 },
  mark: { minWidth: 44, alignItems: 'flex-end', justifyContent: 'flex-end' },
  visa: { color: '#fff', fontWeight: '900', fontStyle: 'italic', letterSpacing: 1 },
  amex: { borderWidth: 1.5, borderColor: '#fff', paddingHorizontal: 5, paddingVertical: 2, borderRadius: 3 },
  amexText: { color: '#fff', fontWeight: '900', letterSpacing: 1 },
  other: { color: '#fff', fontFamily: font.semibold },
})
