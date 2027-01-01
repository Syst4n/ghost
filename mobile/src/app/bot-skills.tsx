/** A bot's skills: the ones it has learned or been given, and the ones every bot shares. */
import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import type { Skill } from '@shared/types'
import { hub } from '../lib/hub'
import { SkeletonRows } from '../components/Skeleton'
import { haptic } from '../lib/haptics'
import { useGroove } from '../lib/store'
import { Sheet } from '../components/SheetHeader'
import { Card, Row } from '../components/Grouped'
import { groupSkills, skillCount, skillOn, skillTitle } from '@shared/lib/skills'
import { Icon } from '../components/Icon'
import { useColors, themedStyles } from '../theme'

export default function BotSkills() {
  const colors = useColors()
  const s = useStyles()
  const { profile } = useLocalSearchParams<{ profile: string }>()
  const bot = useGroove((s) => s.bots.find((b) => b.profile === profile))
  const [skills, setSkills] = useState<Skill[] | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState<Skill | null>(null)

  const reload = () => hub.rest<{ skills: Skill[] }>(`/api/skills?profile=${encodeURIComponent(profile)}`)
    .then((r) => setSkills(r.skills ?? []))
    .catch((e) => { setError((e as Error).message); setSkills([]) })
  useEffect(() => { void reload() }, [profile])

  const groups = useMemo(() => groupSkills(skills ?? [], bot?.name ?? 'This bot', filter), [skills, filter, bot?.name])
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  // The switch moves at once; the PC's answer is what counts.
  const turn = (names: string[], on: boolean) => {
    haptic('selection')
    setError('')
    setSkills((all) => all?.map((k) => (names.includes(k.name) ? { ...k, on } : k)) ?? null)
    hub.rest<{ skills: Skill[] }>('/api/skills/toggle', { profile, names, on }).then((r) => setSkills(r.skills)).catch((e) => { setError((e as Error).message); void reload() })
  }

  // After every hook: opening a skill used to skip one of them, which React stops the page for (KHA-159).
  if (editing) {
    return <SkillEditor profile={profile} skill={editing} onBack={() => setEditing(null)}
      onChanged={() => { setEditing(null); void reload() }} />
  }

  return (
    <Sheet title={bot ? `${bot.name}’s Skills` : 'Skills'} contentStyle={s.content}>
      <Text style={s.hint}>Step-by-step instructions for a kind of job. Ask the bot to "save this as a skill" to add one. Turn off what it doesn't need: it answers with less to read.</Text>
      <View style={s.search}>
        <Icon name="magnifyingglass" size={15} color={colors.text4} />
        <TextInput style={s.searchInput} value={filter} onChangeText={setFilter} placeholder="Find a skill" placeholderTextColor={colors.text4}
          keyboardAppearance={colors.scheme} autoCapitalize="none" autoCorrect={false} clearButtonMode="while-editing" />
      </View>
      {skills === null ? <SkeletonRows face={0} style={{ marginTop: 12 }} /> : null}
      {groups.map((g) => {
        const shut = folded[g.id] ?? (!g.own && !filter.trim())
        const anyOn = g.skills.some(skillOn)
        return (
          <View key={g.id} style={{ gap: 6 }}>
            <View style={s.groupHead}>
              <Pressable style={s.groupTap} accessibilityRole="button" accessibilityState={{ expanded: !shut }} onPress={() => { haptic('selection'); setFolded((f) => ({ ...f, [g.id]: !shut })) }}>
                <Icon name={shut ? 'chevron.right' : 'chevron.down'} size={13} color={colors.text3} />
                <Text style={s.groupName}>{g.title}</Text>
                <Text style={s.groupCount}>{skillCount(g.skills)}</Text>
              </Pressable>
              {!g.own ? <Switch value={anyOn} accessibilityLabel={`All of ${g.title}`} onValueChange={(v) => turn(g.skills.map((k) => k.name), v)} /> : null}
            </View>
            {shut ? null : <Card>
              {g.skills.map((k) => (
                <Row key={k.path || k.name} title={skillTitle(k.name)} subtitle={k.description || undefined} chevron={false} onPress={() => setEditing(k)}
                  right={<Switch value={skillOn(k)} accessibilityLabel={skillTitle(k.name)} onValueChange={(v) => turn([k.name], v)} />} />
              ))}
            </Card>}
          </View>
        )
      })}
      {skills !== null && !groups.length && !error ? <Text style={s.hint}>No skills found.</Text> : null}
      {!!error && <Text style={s.error}>{error}</Text>}
    </Sheet>
  )
}

/** View one skill's SKILL.md, edit and save it, or delete the skill. Owner's own edit; the curator's agent-lock
 *  only stops the bots from changing it, not the owner. */
function SkillEditor({ profile, skill, onBack, onChanged }: {
  profile: string; skill: Skill; onBack: () => void; onChanged: () => void
}) {
  const colors = useColors()
  const s = useStyles()
  const [text, setText] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    hub.rest<{ content: string }>(`/api/skills/file?profile=${encodeURIComponent(profile)}&path=${encodeURIComponent(skill.path)}`)
      .then((d) => { setText(d.content); setSaved(d.content) }).catch((e) => setError((e as Error).message))
  }, [profile, skill.path])
  const save = () => {
    if (text === null || busy) return
    setBusy(true)
    hub.rest('/api/skills/save', { profile, path: skill.path, content: text })
      .then(() => { haptic('success'); onChanged() })
      .catch((e) => { setError((e as Error).message); setBusy(false) })
  }
  const remove = () => {
    Alert.alert(`Delete ${skill.name}?`, 'This removes the skill folder for good.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => {
        setBusy(true)
        hub.rest('/api/skills/delete', { profile, path: skill.path })
          .then(() => { haptic('success'); onChanged() })
          .catch((e) => { setError((e as Error).message); setBusy(false) })
      } },
    ])
  }
  return (
    <Sheet title={skill.name} onClose={onBack} contentStyle={s.content}>
      {skill.description ? <Text style={s.hint}>{skill.description}</Text> : null}
      {!!error && <Text style={s.error}>{error}</Text>}
      {text === null ? <ActivityIndicator style={{ marginTop: 30 }} color={colors.text3} /> : (
        <TextInput style={s.editor} value={text} onChangeText={setText} multiline textAlignVertical="top"
          autoCapitalize="none" autoCorrect={false} spellCheck={false} keyboardAppearance={colors.scheme} />
      )}
      <View style={s.editActions}>
        <Pressable onPress={remove} disabled={busy || text === null} style={({ pressed }) => [s.delBtn, pressed && { opacity: 0.6 }]}>
          <Icon name="trash" size={15} color={colors.danger} />
          <Text style={s.delText}>Delete</Text>
        </Pressable>
        <Pressable onPress={save} disabled={busy || text === null || text === saved}
          style={({ pressed }) => [s.saveBtn, (busy || text === null || text === saved) && { opacity: 0.4 }, pressed && { opacity: 0.7 }]}>
          <Text style={s.saveText}>{busy ? 'Saving…' : 'Save'}</Text>
        </Pressable>
      </View>
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 14, minHeight: 44 },
  groupTap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingLeft: 4 },
  groupName: { color: colors.text, fontSize: 17, fontWeight: '600' },
  groupCount: { color: colors.text3, fontSize: 13 },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 8 },
  hint: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 16, marginBottom: 6 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, borderRadius: 22, backgroundColor: colors.group, paddingHorizontal: 14 },
  searchInput: { flex: 1, color: colors.text, fontSize: 16 },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center', marginTop: 10 },
  editor: { minHeight: 300, borderRadius: 16, backgroundColor: colors.group, padding: 14, color: colors.text, fontSize: 14,
    lineHeight: 20, fontFamily: 'Menlo', marginHorizontal: 16 },
  editActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 16, marginTop: 10 },
  delBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 4 },
  delText: { color: colors.danger, fontSize: 15, fontWeight: '500' },
  saveBtn: { height: 44, paddingHorizontal: 22, borderRadius: 22, backgroundColor: colors.text, justifyContent: 'center' },
  saveText: { color: colors.bg, fontSize: 15, fontWeight: '600' },
}))
