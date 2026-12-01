/** A bot's skills: the ones it has learned or been given, and the ones every bot shares. */
import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import type { Skill } from '@shared/types'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { Sheet } from '../components/SheetHeader'
import { Card, Label, Row } from '../components/Grouped'
import { Icon } from '../components/Icon'
import { colors } from '../theme'

const GROUPS: { source: string; label: string }[] = [
  { source: 'bot', label: 'This bot’s own' },
  { source: 'shared', label: 'Shared by every bot' },
  { source: 'external', label: 'From other folders' },
]

export default function BotSkills() {
  const { profile } = useLocalSearchParams<{ profile: string }>()
  const bot = useGroove((s) => s.bots.find((b) => b.profile === profile))
  const [skills, setSkills] = useState<Skill[] | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')

  useEffect(() => {
    hub.rest<{ skills: Skill[] }>(`/api/skills?profile=${encodeURIComponent(profile)}`)
      .then((r) => setSkills(r.skills ?? []))
      .catch((e) => { setError((e as Error).message); setSkills([]) })
  }, [profile])

  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const shown = (skills ?? []).filter((k) => !q || k.name.toLowerCase().includes(q) || (k.description ?? '').toLowerCase().includes(q))
    return GROUPS.map((g) => ({ ...g, rows: shown.filter((k) => (k.source || 'bot') === g.source) })).filter((g) => g.rows.length)
  }, [skills, filter])

  return (
    <Sheet half title={bot ? `${bot.name}’s Skills` : 'Skills'} contentStyle={s.content}>
      <Text style={s.hint}>Bots learn new skills from their own chats. Ask a bot to "save this as a skill", or to share one with every bot.</Text>
      <View style={s.search}>
        <Icon name="magnifyingglass" size={15} color={colors.text4} />
        <TextInput style={s.searchInput} value={filter} onChangeText={setFilter} placeholder="Find a skill" placeholderTextColor={colors.text4}
          keyboardAppearance="dark" autoCapitalize="none" autoCorrect={false} clearButtonMode="while-editing" />
      </View>
      {skills === null ? <ActivityIndicator style={{ marginTop: 30 }} color={colors.text3} /> : null}
      {groups.map((g) => (
        <View key={g.source}>
          <Label>{`${g.label} · ${g.rows.length}`}</Label>
          <Card>
            {g.rows.slice(0, 120).map((k) => (
              <Row key={k.path || k.name} title={k.name} subtitle={k.description || k.category || undefined} chevron={false} />
            ))}
          </Card>
        </View>
      ))}
      {skills !== null && !groups.length && !error ? <Text style={s.hint}>No skills found.</Text> : null}
      {!!error && <Text style={s.error}>{error}</Text>}
    </Sheet>
  )
}

const s = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 8 },
  hint: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 16, marginBottom: 6 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, borderRadius: 22, backgroundColor: '#262628', paddingHorizontal: 14 },
  searchInput: { flex: 1, color: colors.text, fontSize: 16 },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center', marginTop: 10 },
})
