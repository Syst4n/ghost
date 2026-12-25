/**
 * The Buyer's pay card on iPhone (KHA-133 step 4); the PC app has app/src/components/PayCard.tsx. The total, items
 * and picture were read by the hub from the checkout page, the address and contact from Owner's saved details.
 * Pay: the hub types the card and presses the shop's button once. Change: other saved details go back to the Buyer.
 */
import { useState } from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import { approvalAge, checkoutFieldLine, type Checkout, type PendingApproval } from '@shared/lib/approvals'
import { useApprovals } from '../lib/approvals'
import { haptic } from '../lib/haptics'
import { font, themedStyles, useColors } from '../theme'
import { Icon } from './Icon'

function Choice({ label, value, options, onPick }: { label: string; value: string; options: string[]; onPick: (v: string) => void }) {
  const s = useStyles()
  return (
    <View style={s.choice}>
      <Text style={s.key}>{label}</Text>
      <View style={s.chips}>
        {options.map((o) => (
          <Pressable key={o} onPress={() => { haptic('selection'); onPick(o) }} accessibilityState={{ selected: o === value }}
            style={[s.chip, o === value && s.chipOn]}>
            <Text style={[s.chipText, o === value && s.chipTextOn]}>{o}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  )
}

export function PayCard({ item, checkout, name }: { item: PendingApproval; checkout: Checkout; name: string }) {
  const colors = useColors()
  const s = useStyles()
  const busy = useApprovals((st) => st.busy[item.id])
  const decide = useApprovals((st) => st.decide)
  const [changing, setChanging] = useState(false)
  const [address, setAddress] = useState(checkout.identity)
  const [contact, setContact] = useState(checkout.contact || checkout.identity)
  const [big, setBig] = useState(false)
  const mismatch = Object.values(checkout.fieldCheck).some((v) => v !== 'match')
  const facts: [string, string][] = [
    ['Deliver to', `${checkout.address || '—'} (${checkout.identity})`],
    ['Contact', [checkout.email, checkout.phone].filter(Boolean).join(' · ') + (checkout.contact && checkout.contact !== checkout.identity ? ` (${checkout.contact})` : '')],
    ['Card', checkout.card],
    ['Button', `“${checkout.button}”`],
    ['Limits', checkout.limits],
  ]
  return (
    <View style={s.card} accessibilityRole="alert" accessibilityLabel={`${name} wants to pay ${checkout.total} at ${checkout.site}`}>
      <View style={s.meta}>
        <Text style={s.badge}>Pay</Text>
        <Text style={s.metaText}>{name} · needs your OK · {approvalAge(item.ts)}</Text>
      </View>
      <Text style={s.total}>{checkout.total}</Text>
      <Text style={s.site}>at {checkout.site}</Text>
      {!!checkout.shot && (
        <Pressable onPress={() => setBig(!big)} accessibilityLabel={big ? 'Smaller picture' : 'Bigger picture'}>
          <Image source={{ uri: checkout.shot }} style={[s.shot, big && s.shotBig]} resizeMode={big ? 'contain' : 'cover'} />
        </Pressable>
      )}
      {checkout.items.map((it) => <Text key={it} style={s.item} selectable>• {it}</Text>)}
      <View style={s.facts}>
        {facts.map(([k, v]) => (
          <View key={k} style={s.fact}><Text style={s.key}>{k}</Text><Text style={s.value} selectable>{v || '—'}</Text></View>
        ))}
      </View>
      <Text style={[s.check, mismatch && { color: colors.danger, fontFamily: font.semibold }]}>{checkoutFieldLine(checkout)}</Text>
      {changing && (
        <View style={s.change}>
          <Choice label="Address from" value={address} options={checkout.choices} onPick={setAddress} />
          <Choice label="Email and phone from" value={contact} options={checkout.choices} onPick={setContact} />
        </View>
      )}
      <View style={s.actions}>
        <Pressable disabled={!!busy} onPress={() => { haptic('selection'); void decide(item.id, 'deny') }} style={({ pressed }) => [s.btn, s.deny, (pressed || busy) && s.dim]}>
          <Icon name="xmark" size={13} color={colors.danger} />
          <Text style={[s.btnText, { color: colors.danger }]}>{busy === 'deny' ? 'Stopping…' : 'Deny'}</Text>
        </Pressable>
        <Pressable disabled={!!busy || !checkout.choices.length}
          onPress={() => (changing ? void decide(item.id, 'change', { identity: address, contact }) : setChanging(true))}
          style={({ pressed }) => [s.btn, s.deny, (pressed || busy) && s.dim]}>
          <Icon name="pencil" size={13} color={colors.text} />
          <Text style={s.btnText}>{changing ? (busy === 'change' ? 'Sending…' : 'Use these') : 'Change'}</Text>
        </Pressable>
      </View>
      <Pressable disabled={!!busy || changing} onPress={() => { haptic('success'); void decide(item.id, 'once') }}
        style={({ pressed }) => [s.btn, s.pay, (pressed || busy || changing) && s.dim]}>
        <Icon name="checkmark" size={13} color={colors.onPrimary} />
        <Text style={[s.btnText, { color: colors.onPrimary }]}>{busy === 'once' ? 'Paying…' : `Pay ${checkout.total}`}</Text>
      </Pressable>
    </View>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  card: {
    padding: 14, gap: 6, borderRadius: 22, backgroundColor: colors.glass, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassLine,
    shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 8 },
  },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badge: { overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 1, borderRadius: 9, fontFamily: font.semibold, fontSize: 12, color: colors.danger, backgroundColor: 'rgba(255,92,99,0.16)' },
  metaText: { flexShrink: 1, fontFamily: font.text, fontSize: 12, color: colors.text3 },
  total: { fontFamily: font.semibold, fontSize: 28, color: colors.text, fontVariant: ['tabular-nums'] },
  site: { marginTop: -4, fontFamily: font.text, fontSize: 14, color: colors.text2 },
  shot: { width: '100%', height: 140, borderRadius: 12, backgroundColor: colors.surface2 },
  shotBig: { height: 420 },
  item: { fontFamily: font.text, fontSize: 13, color: colors.text },
  facts: { gap: 3 },
  fact: { flexDirection: 'row', gap: 8 },
  key: { width: 82, fontFamily: font.text, fontSize: 13, color: colors.text2 },
  value: { flex: 1, fontFamily: font.text, fontSize: 13, color: colors.text },
  check: { fontFamily: font.text, fontSize: 13, color: colors.text2 },
  change: { gap: 8 },
  choice: { gap: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: colors.control },
  chipOn: { backgroundColor: colors.text },
  chipText: { fontFamily: font.text, fontSize: 13, color: colors.text },
  chipTextOn: { color: colors.onPrimary },
  actions: { marginTop: 4, flexDirection: 'row', gap: 8 },
  btn: { flex: 1, height: 42, borderRadius: 21, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  deny: { backgroundColor: colors.control },
  pay: { flex: 0, backgroundColor: colors.text },
  dim: { opacity: 0.6 },
  btnText: { fontFamily: font.semibold, fontSize: 16, color: colors.text },
}))
