/**
 * Settings › Routing on the iPhone (KHA-124), the phone's version of the Mac's Routing and router dashboard
 * (app/src/components/RouterSettings.tsx): the switches, the router's name, each bot's job and models with its
 * pay-per-use cap, and the last week's numbers. Built only from what the hub really measured.
 */
import { useEffect, useMemo, useState } from 'react'
import { Alert, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import { router } from 'expo-router'
import type { Bot } from '@shared/types'
import { useGroove } from '../../lib/store'
import { modelLabel, routerStats, useRouter, type RouterStats } from '../../lib/router'
import { Sheet } from '../../components/SheetHeader'
import { Card, Label, Row } from '../../components/Grouped'
import { Avatar } from '../../components/Avatar'
import { Beacon } from '../../components/Beacon'
import { CapCard, isPayPerUse, useCaps } from '../../components/CapCard'
import { themedStyles, useColors } from '../../theme'

const pct = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : '0%')

function models(b: Bot): string {
  const m = b.models
  if (m?.mode === 'auto' && m.fast?.model && m.deep?.model && m.fast.model !== m.deep.model) return `${modelLabel(m.fast.model)} → ${modelLabel(m.deep.model)}`
  const one = m?.mode === 'deep' ? m.deep?.model : m?.mode === 'fast' ? m.fast?.model : b.model?.model
  return `${modelLabel(one)}${m?.mode && m.mode !== 'auto' ? ' · locked' : ''}`
}

export default function Routing() {
  const s = useStyles()
  const colors = useColors()
  const { settings, load, save } = useRouter()
  const bots = useGroove((st) => st.bots)
  const visible = useMemo(() => bots.filter((b) => !b.hidden), [bots])
  const [name, setName] = useState(settings.name)
  const [stats, setStats] = useState<RouterStats | null>(null)
  const [caps, setCaps] = useCaps()
  useEffect(() => { void load(); void routerStats(7).then(setStats).catch(() => {}) }, [load])
  useEffect(() => setName(settings.name), [settings.name])
  const change = (patch: Parameters<typeof save>[0]) => void save(patch).catch((e: Error) => Alert.alert('Not saved', e.message))
  const jobOf = (p: string) => {
    const t = stats?.team.find((x) => x.profile === p)
    if (!t) return ''
    if (t.home) return 'Main bot · gets the rest'
    return t.draft || !t.job ? 'No job yet · write one in Edit Bot' : t.job.replace(/^-\s*/, '')
  }
  const paid = visible.filter(isPayPerUse)
  const totalModels = stats ? Object.values(stats.models).reduce((a, b) => a + b, 0) : 0
  const spend = Object.values(stats?.paidSpend ?? {}).reduce((a, b) => a + b, 0)
  return (
    <Sheet title="Routing" contentStyle={s.content}>
      <View style={s.head}>
        <Beacon size={44} glow label={settings.name} />
        <Text style={s.lead}>Picks the bot by topic and the model by difficulty. Unsure always means the stronger model.</Text>
      </View>

      <Card>
        <Row title="Router" subtitle={settings.enabled ? 'New tasks go to the best bot' : 'Off: tasks go to your main bot'} chevron={false}
          right={<Switch value={settings.enabled} onValueChange={(on) => change({ enabled: on })} accessibilityLabel="Router" />} />
        <Row title="Trial mode" subtitle={settings.topicLive ? 'Off: picks bots by topic' : 'Only logs its topic picks'} chevron={false}
          right={<Switch value={!settings.topicLive} onValueChange={(on) => change({ topicLive: !on })} accessibilityLabel="Trial mode" />} />
        <Row title="Ask when two fit" subtitle="Else it picks the closest" chevron={false}
          right={<Switch value={settings.askWhenClose} onValueChange={(on) => change({ askWhenClose: on })} accessibilityLabel="Ask when two fit" />} />
      </Card>

      <Label>Name</Label>
      <Card>
        <View style={s.nameRow}>
          <Text style={s.nameLabel}>Router name</Text>
          <TextInput style={s.nameInput} value={name} maxLength={24} onChangeText={setName} keyboardAppearance={colors.scheme}
            returnKeyType="done" accessibilityLabel="Router name" placeholderTextColor={colors.text4}
            onEndEditing={() => { if (name.trim() && name.trim() !== settings.name) change({ name: name.trim() }) }} />
        </View>
      </Card>
      <Text style={s.foot}>Shown on hand-offs and on Threads.</Text>

      <Label>Bots</Label>
      <Card>
        {visible.map((b) => {
          const cap = caps.caps[b.profile]
          const spend = isPayPerUse(b) ? `$${(caps.spentToday[b.profile] ?? 0).toFixed(2)}${cap ? ` of $${cap.toFixed(2)}` : ' · no cap'}` : 'no cap'
          const line = [models(b), `thinking ${b.thinking || 'auto'}`, spend].join(' · ')
          const job = jobOf(b.profile)
          return (
            <Row key={b.profile} left={<Avatar bot={b} size={34} />} title={b.name} subtitle={job ? `${line}\n${job}` : line}
              onPress={() => router.push({ pathname: '/settings/bot-model', params: { profile: b.profile } })} />
          )
        })}
      </Card>
      <Text style={s.foot}>Tap a bot to change its models, thinking and cap. A locked bot always uses its one model.</Text>

      {paid.length > 0 && <Label>Pay-per-use caps</Label>}
      {paid.map((b) => <View key={b.profile} style={{ marginBottom: 10 }}><CapCard bot={b} caps={caps} onCaps={setCaps} compact /></View>)}
      {paid.length > 0 && <Text style={s.foot}>Only pay-per-use models (OpenRouter, API keys). Codex and other subscriptions have no cap. At the cap the bot stops and asks you; it never drops to a weaker model.</Text>}

      <Label>Last 7 days</Label>
      {stats ? (
        <>
          <View style={s.kpis}>
            {[
              ['Tasks routed', String(stats.messages)], ['Strong model', pct(stats.deep, stats.messages)], ['Moved by you', String(stats.changedBot)],
              ['Stronger pressed', String(stats.stronger)], ['Answered free', String(stats.answeredFree)], ['Pay-per-use', `$${spend.toFixed(2)}`],
            ].map(([k, v]) => (
              <View key={k} style={s.kpi}><Text style={s.kpiLabel}>{k}</Text><Text style={s.kpiValue}>{v}</Text></View>
            ))}
          </View>
          <Card>
            <Row title="Which model answered" chevron={false} subtitle={totalModels
              ? Object.entries(stats.models).map(([m, n]) => `${modelLabel(m)} ${pct(n, totalModels)}`).join(' · ') : 'No tasks routed yet.'} />
            <Row title="What the router could learn" chevron={false} subtitle={stats.lessons.length
              ? stats.lessons.map((l) => l.text).join('\n') : 'Nothing yet. It learns from Change bot, Stronger and which bot you pick when it asks.'} />
          </Card>
          <Text style={s.foot}>{stats.laya ? `Local decision model (Laya) is running · picks take about ${Math.max(stats.medianMs, 1)} ms.` : 'Local decision model is off: rules only.'}</Text>
        </>
      ) : <Text style={s.foot}>Loading…</Text>}
    </Sheet>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 8 },
  head: { alignItems: 'center', gap: 14, paddingVertical: 10 },
  lead: { color: colors.text2, fontSize: 15, textAlign: 'center', lineHeight: 21, paddingHorizontal: 12 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, minHeight: 56 },
  nameLabel: { color: colors.text, fontSize: 16.5 },
  nameInput: { flex: 1, color: colors.text, fontSize: 16.5, textAlign: 'right', paddingVertical: 12 },
  foot: { color: colors.text3, fontSize: 13, lineHeight: 18, marginHorizontal: 18, marginTop: 2, marginBottom: 6 },
  kpis: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  kpi: { width: '31.5%', backgroundColor: colors.group, borderRadius: 18, padding: 12, gap: 4 },
  kpiLabel: { color: colors.text3, fontSize: 12 },
  kpiValue: { color: colors.text, fontSize: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
}))
