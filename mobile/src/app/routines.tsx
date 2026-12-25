/** A bot's routines (Hermes cron jobs): switches to pause and resume them, and an editor to change one or add one. */
import { useEffect, useState } from 'react'
import { StyleSheet, Switch, Text } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import type { Routine } from '@shared/types'
import { draftOf, emptyDraft, ownWhen, sayMoment, sayWhen, type RoutineDraft } from '@shared/lib/routinesPage'
import { useGroove } from '../lib/store'
import { hub } from '../lib/hub'
import { SkeletonRows } from '../components/Skeleton'
import { haptic } from '../lib/haptics'
import { Sheet, SheetAction } from '../components/SheetHeader'
import { Card, Row } from '../components/Grouped'
import { RoutineEditor } from '../components/RoutineEditor'
import { themedStyles } from '../theme'

export default function Routines() {
  const s = useStyles()
  const { profile } = useLocalSearchParams<{ profile: string }>()
  const bot = useGroove((s) => s.bots.find((b) => b.profile === profile))
  const [rows, setRows] = useState<Routine[] | null>(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<RoutineDraft | null>(null)
  useEffect(() => {
    if (editing) return
    hub.rest<{ routines?: Routine[]; error?: string }>(`/api/routines?profile=${encodeURIComponent(profile)}`)
      .then((d) => { setRows(d.routines ?? []); if (d.error) setError(d.error) }).catch((e: Error) => setError(e.message))
  }, [profile, editing])
  const toggle = (r: Routine, enabled: boolean) => {
    haptic('selection')
    setRows((list) => list?.map((x) => (x.id === r.id ? { ...x, enabled } : x)) ?? null)
    hub.rest<{ routines?: Routine[] }>('/api/routines/toggle', { profile, id: r.id, enabled })
      .then((d) => { if (d.routines) setRows(d.routines) }).catch((e: Error) => setError(e.message))
  }
  if (editing) return <RoutineEditor start={editing} onClose={() => setEditing(null)} />
  return (
    <Sheet title="Routines" contentStyle={s.content}
      right={<SheetAction label="New" onPress={() => { haptic('selection'); setEditing(emptyDraft(profile)) }} disabled={!rows} />}>
      {!rows && !error && <SkeletonRows face={0} rows={4} style={{ marginTop: 8 }} />}
      {rows && rows.length > 0 && (
        <Card>
          {rows.map((r) => (
            <Row key={r.id} title={r.name} subtitle={[sayWhen(ownWhen(r).when), r.enabled && sayMoment(r.next) ? `next ${sayMoment(r.next)}` : ''].filter(Boolean).join(' · ')} chevron={false}
              onPress={() => { haptic('selection'); setEditing(draftOf({ ...r, profile })) }}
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

const useStyles = themedStyles(colors => StyleSheet.create({
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  empty: { color: colors.text3, textAlign: 'center', marginTop: 50, fontSize: 15, paddingHorizontal: 30, lineHeight: 21 },
  note: { color: colors.text3, fontSize: 13, lineHeight: 18, paddingHorizontal: 4 },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center' },
}))
