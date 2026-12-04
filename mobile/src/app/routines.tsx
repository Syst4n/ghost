/** A bot's routines (Hermes cron jobs): switches to pause and resume them, and an editor to change one or add one. */
import { useEffect, useState } from 'react'
import { ActivityIndicator, Alert, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import type { Routine } from '@shared/types'
import { describeNext, describeWhen, WHEN_HELP, WHEN_PICKS, type RoutineDraft } from '@shared/lib/routines'
import { useGroove } from '../lib/store'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { Sheet, SheetAction } from '../components/SheetHeader'
import { Card, Label, Row } from '../components/Grouped'
import { PressScale } from '../components/Motion'
import { Icon } from '../components/Icon'
import { useColors, themedStyles } from '../theme'

export default function Routines() {
  const colors = useColors()
  const s = useStyles()
  const { profile } = useLocalSearchParams<{ profile: string }>()
  const bot = useGroove((s) => s.bots.find((b) => b.profile === profile))
  const [rows, setRows] = useState<Routine[] | null>(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<RoutineDraft | null>(null)
  useEffect(() => {
    hub.rest<{ routines?: Routine[]; error?: string }>(`/api/routines?profile=${encodeURIComponent(profile)}`)
      .then((d) => { setRows(d.routines ?? []); if (d.error) setError(d.error) }).catch((e: Error) => setError(e.message))
  }, [profile])
  const toggle = (r: Routine, enabled: boolean) => {
    haptic('selection')
    setRows((list) => list?.map((x) => (x.id === r.id ? { ...x, enabled } : x)) ?? null)
    hub.rest<{ routines?: Routine[] }>('/api/routines/toggle', { profile, id: r.id, enabled })
      .then((d) => { if (d.routines) setRows(d.routines) }).catch((e: Error) => setError(e.message))
  }
  const done = (list: Routine[]) => {
    setRows(list)
    setEditing(null)
  }

  if (editing) return <EditRoutine profile={profile} draft={editing} onCancel={() => setEditing(null)} onSaved={done} />
  return (
    <Sheet title="Routines" contentStyle={s.content}
      right={<SheetAction label="New" onPress={() => { haptic('selection'); setEditing({ name: '', when: '', prompt: '' }) }} disabled={!rows} />}>
      {!rows && !error && <ActivityIndicator style={{ marginTop: 40 }} color={colors.text3} />}
      {rows && rows.length > 0 && (
        <Card>
          {rows.map((r) => (
            <Row key={r.id} title={r.name} subtitle={[describeWhen(r.schedule), r.enabled && describeNext(r.next) ? `next ${describeNext(r.next)}` : ''].filter(Boolean).join(' · ')} chevron={false}
              onPress={() => { haptic('selection'); setEditing({ id: r.id, name: r.name, when: r.when || r.schedule, prompt: r.prompt ?? '' }) }}
              right={<Switch value={r.enabled} onValueChange={(v) => toggle(r, v)} />} />
          ))}
        </Card>
      )}
      {rows && !rows.length && <Text style={s.empty}>No routines yet. Tap New, or ask {bot?.name ?? 'the bot'} in chat, for example “every morning at 7, brief me”.</Text>}
      {rows && rows.length > 0 && <Text style={s.note}>Tap a routine to change it.</Text>}
      {!!error && <Text style={s.error}>{error}</Text>}
    </Sheet>
  )
}

function EditRoutine({ profile, draft, onCancel, onSaved }: { profile: string; draft: RoutineDraft; onCancel: () => void; onSaved: (rows: Routine[]) => void }) {
  const colors = useColors()
  const s = useStyles()
  const [name, setName] = useState(draft.name)
  const [when, setWhen] = useState(draft.when)
  const [prompt, setPrompt] = useState(draft.prompt)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ready = !!when.trim() && !!prompt.trim()
  const save = async () => {
    if (!ready || busy) return
    setBusy(true)
    setError('')
    try {
      const d = await hub.rest<{ routines: Routine[] }>('/api/routines/save', { profile, id: draft.id, name, when, prompt })
      haptic('success')
      onSaved(d.routines)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const remove = () => {
    Alert.alert(`Delete ${draft.name || 'this routine'}?`, 'It stops running. You can make it again later.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => {
        hub.rest<{ routines: Routine[] }>('/api/routines/delete', { profile, id: draft.id })
          .then((d) => { haptic('success'); onSaved(d.routines) }).catch((e: Error) => setError(e.message))
      } },
    ])
  }
  return (
    <Sheet title={draft.id ? 'Edit routine' : 'New routine'} onClose={onCancel} contentStyle={s.content}
      right={<SheetAction label="Save" onPress={() => void save()} busy={busy} disabled={!ready} />}>
      <Card>
        <View style={s.formRow}>
          <Text style={s.formLabel}>Name</Text>
          <TextInput style={s.input} value={name} onChangeText={setName} placeholder="Morning brief" placeholderTextColor={colors.text4}
            keyboardAppearance={colors.scheme} maxLength={80} autoCapitalize="sentences" />
        </View>
        <View style={s.formRow}>
          <Text style={s.formLabel}>When</Text>
          <TextInput style={s.input} value={when} onChangeText={setWhen} placeholder="0 7 * * *" placeholderTextColor={colors.text4}
            keyboardAppearance={colors.scheme} autoCapitalize="none" autoCorrect={false} spellCheck={false} />
        </View>
      </Card>
      <View style={s.chips}>
        {WHEN_PICKS.map((p) => (
          <PressScale key={p.when} style={[s.chip, when.trim() === p.when && s.chipOn]} accessibilityRole="button"
            onPress={() => { haptic('selection'); setWhen(p.when) }}>
            <Text style={[s.chipText, when.trim() === p.when && s.chipTextOn]}>{p.label}</Text>
          </PressScale>
        ))}
      </View>
      <Text style={s.note}>{when.trim() && describeWhen(when) !== when.trim() ? `Runs: ${describeWhen(when)}. ` : ''}{WHEN_HELP}</Text>
      <Label>What to do</Label>
      <TextInput style={s.prompt} value={prompt} onChangeText={setPrompt} multiline placeholder="Check my calendar and email, then send me a short brief for today."
        placeholderTextColor={colors.text4} keyboardAppearance={colors.scheme} textAlignVertical="top" />
      {!draft.id && <Text style={s.note}>It reports in this bot's chat.</Text>}
      {!!error && <Text style={s.error}>{error}</Text>}
      {draft.id && (
        <PressScale style={s.delete} onPress={remove} accessibilityRole="button" accessibilityLabel="Delete routine">
          <Icon name="trash" size={15} color={colors.danger} />
          <Text style={s.deleteText}>Delete routine</Text>
        </PressScale>
      )}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  empty: { color: colors.text3, textAlign: 'center', marginTop: 50, fontSize: 15, paddingHorizontal: 30, lineHeight: 21 },
  note: { color: colors.text3, fontSize: 13, lineHeight: 18, paddingHorizontal: 4 },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center' },
  formRow: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  formLabel: { color: colors.text3, fontSize: 13 },
  input: { color: colors.text, fontSize: 17, paddingVertical: 8, minHeight: 40 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { height: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: colors.group, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.text },
  chipText: { color: colors.text, fontSize: 14, fontWeight: '500' },
  chipTextOn: { color: colors.onPrimary },
  prompt: { backgroundColor: colors.group, borderRadius: 22, padding: 16, minHeight: 120, color: colors.text, fontSize: 16, lineHeight: 22 },
  delete: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 48, borderRadius: 24, backgroundColor: colors.group, marginTop: 8 },
  deleteText: { color: colors.danger, fontSize: 16, fontWeight: '500' },
}))
