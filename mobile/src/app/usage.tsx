/** Settings → Usage and costs on the iPhone: spend by day, by model and by bot as bars, for 7, 30 or 90 days.
 *  Twin of UsageSettings on the PC; both read `/api/usage` and shape it with @shared/lib/usage. */
import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { SkeletonRows } from '../components/Skeleton'
import { haptic } from '../lib/haptics'
import { useGroove } from '../lib/store'
import { usagePalette, usageSlices, tokens, money, byCost, USAGE_RANGES, botBars, creditLine, dayColumns, modelBars, resetLabel, subscriptionTitle, usageHeadline, usageKept, planBar, usageNote, keepUsage, usagePath, type Subscription, type Usage, type UsageBar } from '@shared/lib/usage'
import { hub } from '../lib/hub'
import { Sheet } from '../components/SheetHeader'
import { Chips } from '../components/Chips'
import { Label } from '../components/Grouped'
import { font, useColors, themedStyles } from '../theme'

function Bars({ bars }: { bars: UsageBar[] }) {
  const s = useStyles()
  const top = Math.max(...bars.map((b) => b.value), 0) || 1
  return (
    <View style={s.box}>
      {bars.map((b) => (
        <View key={b.key} style={s.bar}>
          <View style={s.barHead}>
            <Text style={s.barLabel} numberOfLines={1}>{b.label}</Text>
            <Text style={s.barValue}>{b.display}</Text>
          </View>
          <View style={s.track}><View style={[s.fill, { width: `${Math.max(2, (b.value / top) * 100)}%` }]} /></View>
          <Text style={s.barDetail} numberOfLines={1}>{b.detail}</Text>
        </View>
      ))}
    </View>
  )
}

/** ChatGPT/Codex subscription windows (short + weekly) as "% used" meters with reset times; real numbers only. */
function SubscriptionUsage({ sub }: { sub: Subscription }) {
  const s = useStyles()
  const palette = usagePalette(useGroove((state) => state.bots))
  const windows = (sub.windows ?? []).filter((w) => w.usedPercent != null)
  if (!sub.available || !windows.length) return null
  return (
    <>
      <Label>{subscriptionTitle(sub)}</Label>
      <View style={s.box}>
        {windows.map((w) => {
          const reset = resetLabel(w.resetAt)
          const bar = planBar(w, palette)
          return (
            <View key={w.label} style={s.bar}>
              <View style={s.barHead}>
                <Text style={s.barLabel} numberOfLines={1}>{w.label}{reset ? <Text style={s.barDetail}>  {reset}</Text> : null}</Text>
                <Text style={s.barValue}>{bar.percent}% used</Text>
              </View>
              <View style={[s.track, s.planTrack]}>
                {bar.parts.length ? bar.parts.map((p) => <View key={p.key} style={{ backgroundColor: p.color, width: `${p.width}%` }} />) : <View style={[s.fill, { width: `${bar.percent}%` }]} />}
              </View>
              {bar.parts.length > 0 && <View style={s.who}>{bar.parts.map((p) => (
                <View key={p.key} style={s.whoItem}><View style={[s.whoDot, { backgroundColor: p.color }]} /><Text style={s.whoText}>{p.name} {p.text}</Text></View>
              ))}</View>}
            </View>
          )
        })}
      </View>
    </>
  )
}

export default function UsageScreen() {
  const colors = useColors()
  const s = useStyles()
  const [days, setDays] = useState<number>(30)
  const [usage, setUsage] = useState<Usage | null>(() => usageKept(30))
  const [error, setError] = useState('')
  // The range you pick shows at once from what was kept; the PC's answer replaces it when it comes in.
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    let gone = false
    setError('')
    const kept = usageKept(days)
    if (kept) setUsage(kept)
    setWaiting(!kept)
    hub.rest<Usage>(usagePath(days)).then((u) => {
      keepUsage(days, u)
      if (!gone) { setUsage(u); setWaiting(false) }
    }, (e: Error) => { if (!gone) { setError(e.message); setWaiting(false) } })
    return () => { gone = true }
  }, [days])
  // The other ranges are read once the first is in, so switching between them doesn't wait.
  const ready = Boolean(usage)
  useEffect(() => {
    if (!ready) return
    for (const d of USAGE_RANGES) {
      if (!usageKept(d)) hub.rest<Usage>(usagePath(d)).then((u) => keepUsage(d, u), () => undefined)
    }
  }, [ready])
  const palette = usagePalette(useGroove((state) => state.bots))
  const format = usage && byCost(usage) ? money : tokens
  const columns = usage ? dayColumns(usage) : []
  const top = Math.max(...columns.map((c) => c.value), 0) || 1
  const credit = usage ? creditLine(usage.openrouter) : ''
  const marks = new Set([0, Math.floor(columns.length / 2), columns.length - 1])
  // Tap a day to read its number; the newest day shows until then (KHA-61: the chart had no values).
  const [picked, setPicked] = useState<number | null>(null)
  useEffect(() => setPicked(null), [days])
  const shown = columns.length ? columns[picked ?? columns.length - 1] : undefined
  return (
    <Sheet title="Usage and costs" contentStyle={s.content}>
      <View style={s.chips}>
        <Chips items={USAGE_RANGES.map((d) => ({ id: String(d), label: `${d} days` }))} value={String(days)}
          onChange={(id) => setDays(Number(id))} />
        {waiting && usage ? <ActivityIndicator size="small" color={colors.text3} style={s.reading} /> : null}
      </View>
      {error && !usage ? <Text style={s.note}>{error}</Text> : !usage ? <SkeletonRows face={0} style={{ marginTop: 12 }} /> : <>
        <View>
          <Text style={s.headline}>{usageHeadline(usage)}</Text>
          {credit ? <Text style={s.note}>{credit}</Text> : null}
        </View>
        {usage.subscription ? <SubscriptionUsage sub={usage.subscription} /> : null}
        {(usage.subscriptions ?? []).map((sub) => <SubscriptionUsage key={sub.provider} sub={sub} />)}
        <Label>{`By ${days > 31 ? 'week' : 'day'} · ${byCost(usage) ? 'USD' : 'tokens'}`}</Label>
        <View style={s.box}>
          {shown ? <Text style={s.dayValue}>{shown.label} · <Text style={s.dayValueNum}>{shown.display}</Text></Text> : null}
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <View style={{ width: 44, justifyContent: 'space-between' }}>{[top, top / 2, 0].map((v) => <Text key={v} style={s.dayLabel}>{format(v)}</Text>)}</View>
          <View style={[s.days, { flex: 1 }]}>
            {columns.map((c, i) => (
              <Pressable key={i} style={s.day} onPress={() => { haptic('selection'); setPicked(i) }}
                accessibilityRole="button" accessibilityLabel={`${c.label}: ${c.display}`}>
                <View style={s.col}><View style={[s.colFill, (picked ?? columns.length - 1) === i && s.colPicked, { height: `${c.value ? Math.max(3, (c.value / top) * 100) : 0}%`, flexDirection: 'column-reverse', overflow: 'hidden' }]}>
                  {usageSlices(c.parts, palette).map((b) => <View key={b.key} style={{ backgroundColor: b.color, flex: b.share }} />)}
                </View></View>
              </Pressable>
            ))}
          </View>
          </View>
          <View style={[s.dayLabels, { marginLeft: 50 }]}>
            {columns.map((c, i) => <Text key={i} style={[s.dayLabel, !marks.has(i) && s.hidden]} numberOfLines={1}>{marks.has(i) ? c.label : ''}</Text>)}
          </View>
        </View>
        <Text style={s.barDetail}>{usageSlices(shown?.parts, palette).map((b) => <Text key={b.key}><Text style={{ color: b.color }}>●</Text> {b.name} {format(b.value)}   </Text>)}</Text>
        {usage.models.length ? <>
          <Label>By model</Label>
          <Bars bars={modelBars(usage)} />
          <Label>By bot</Label>
          <Bars bars={botBars(usage)} />
        </> : <Text style={s.note}>No chats in this time yet.</Text>}
        <Text style={s.note}>{usageNote(usage, 'your PC')}</Text>
      </>}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 48, gap: 12 },
  chips: { marginHorizontal: -16 },
  reading: { position: 'absolute', right: 20, top: 0, bottom: 0 },
  headline: { color: colors.text, fontFamily: font.semibold, fontSize: 20, fontWeight: '600', lineHeight: 26 },
  note: { color: colors.text4, fontFamily: font.text, fontSize: 13, lineHeight: 18, marginTop: 4 },
  box: { backgroundColor: colors.group, borderRadius: 22, padding: 16, gap: 14 },
  days: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 120 },
  day: { flex: 1, height: '100%' },
  col: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.control, borderRadius: 3, overflow: 'hidden' },
  colFill: { width: '100%', backgroundColor: colors.text3, borderRadius: 3 },
  colPicked: { backgroundColor: colors.text },
  dayValue: { color: colors.text3, fontFamily: font.text, fontSize: 14 },
  dayValueNum: { color: colors.text, fontFamily: font.semibold, fontWeight: '600' },
  dayLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -6 },
  dayLabel: { color: colors.text4, fontSize: 11, fontFamily: font.text },
  hidden: { display: 'none' },
  bar: { gap: 5 },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  barLabel: { flex: 1, color: colors.text, fontFamily: font.text, fontSize: 16 },
  barValue: { color: colors.text, fontFamily: font.semibold, fontSize: 16, fontVariant: ['tabular-nums'] },
  planTrack: { flexDirection: 'row', height: 12, borderRadius: 6, backgroundColor: colors.scheme === 'dark' ? '#48484c' : '#e2e2e6' },
  who: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 4, marginTop: 7 },
  whoItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  whoDot: { width: 9, height: 9, borderRadius: 5, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.text3 },
  whoText: { color: colors.text3, fontSize: 13 },
  track: { height: 6, borderRadius: 6, backgroundColor: colors.control, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 6, backgroundColor: colors.text2 },
  barDetail: { color: colors.text4, fontFamily: font.text, fontSize: 12.5 },
}))
