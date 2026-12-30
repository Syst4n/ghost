/** Settings → Buyer on iPhone (KHA-133 step 4): the money limits the hub holds the Buyer to, and its orders. Twin of
 *  the PC's BuyerSettings; both read /api/buyer/settings and shape it with @shared/lib/buyer. */
import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native'
import { buyerFrom, orderLine, type BuyerSettingsData } from '@shared/lib/buyer'
import { hub } from '../../lib/hub'
import { haptic } from '../../lib/haptics'
import { Sheet, SheetAction } from '../../components/SheetHeader'
import { useColors, themedStyles } from '../../theme'

export default function BuyerScreen() {
  const colors = useColors()
  const s = useStyles()
  const [data, setData] = useState<BuyerSettingsData | null>(null)
  const [per, setPer] = useState('')
  const [month, setMonth] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const take = (raw: unknown) => {
    const d = buyerFrom(raw)
    setData(d)
    setPer(String(d.limits.perPurchase))
    setMonth(String(d.limits.perMonth))
  }
  useEffect(() => { hub.rest('/api/buyer/settings').then(take).catch((e) => setNote((e as Error).message)) }, [])
  const save = async () => {
    const perPurchase = Number(per.replace(',', '.'))
    const perMonth = Number(month.replace(',', '.'))
    if (!Number.isFinite(perPurchase) || !Number.isFinite(perMonth) || perPurchase < 0 || perMonth < 0) {
      setNote('Limits are amounts in euros, like 50.')
      return
    }
    setBusy(true)
    try {
      take(await hub.rest('/api/buyer/settings', { perPurchase, perMonth }))
      haptic('success')
      setNote('Saved. The Buyer can’t go over these, even with your OK.')
    } catch (e) {
      setNote((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet title="Buyer" right={<SheetAction label="Save" onPress={() => void save()} busy={busy} disabled={!data} />}>
      {!data ? <ActivityIndicator color={colors.text3} /> : (
        <>
          <Text style={s.hint}>The Buyer asks you before every payment, on a card with a picture of the checkout. The hub also refuses anything over these limits.</Text>
          <View style={s.row}>
            <View style={s.cell}>
              <Text style={s.label}>Per purchase (€)</Text>
              <TextInput style={s.field} value={per} onChangeText={setPer} keyboardType="decimal-pad" keyboardAppearance={colors.scheme} />
            </View>
            <View style={s.cell}>
              <Text style={s.label}>Per month (€)</Text>
              <TextInput style={s.field} value={month} onChangeText={setMonth} keyboardType="decimal-pad" keyboardAppearance={colors.scheme} />
            </View>
          </View>
          <Text style={s.hint}>Spent this month: {data.monthSpent.toFixed(2)} € of {data.limits.perMonth.toFixed(0)} €</Text>
          <Text style={s.label}>Orders</Text>
          {!data.orders.length && <Text style={s.hint}>No orders yet.</Text>}
          {data.orders.map((o) => {
            const { title, detail } = orderLine(o)
            return (
              <View key={o.id} style={s.order}>
                <Text style={s.orderTitle}>{title}</Text>
                <Text style={s.hint} selectable>{detail}</Text>
              </View>
            )
          })}
        </>
      )}
      {!!note && <Text style={s.hint}>{note}</Text>}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  label: { color: colors.text, fontSize: 16, fontWeight: '600', marginHorizontal: 4, marginTop: 6 },
  hint: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 4 },
  row: { flexDirection: 'row', gap: 10 },
  cell: { flex: 1, gap: 6 },
  field: { height: 48, backgroundColor: colors.group, borderRadius: 16, paddingHorizontal: 16, color: colors.text, fontSize: 18, fontVariant: ['tabular-nums'] },
  order: { gap: 2, padding: 12, borderRadius: 16, backgroundColor: colors.group },
  orderTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
}))
