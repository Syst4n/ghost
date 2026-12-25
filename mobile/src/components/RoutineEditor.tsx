/**
 * The routine editor sheet (KHA-164), the same as on the Mac: name, what to do, bot, when and model. A new one starts from
 * one sentence; the hub suggests the rest and nothing is made until Create.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native'
import {
  botNote, botOrder, draftFrom, draftOf, emptyDraft, modelNote, modelPicks, readWhen, saveBody, sayWhen, suggestBody, whenPicks, writeWhen,
  type RoutineDraft, type Suggested,
} from '@shared/lib/routinesPage'
import { homeBot } from '@shared/lib/home'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { useRoutines } from '../lib/routinesLive'
import { modelLabel } from '../lib/routerText'
import { haptic } from '../lib/haptics'
import { Avatar } from './Avatar'
import { Label } from './Grouped'
import { Icon } from './Icon'
import { PressScale } from './Motion'
import { Sheet, SheetAction } from './SheetHeader'
import { font, themedStyles, useColors } from '../theme'

const DAYS: [number, string, string][] = [[1, 'M', 'Monday'], [2, 'T', 'Tuesday'], [3, 'W', 'Wednesday'], [4, 'T', 'Thursday'], [5, 'F', 'Friday'], [6, 'S', 'Saturday'], [0, 'S', 'Sunday']]

/** 'new' asks for one sentence first. */
export function RoutineEditor({ start, onClose }: { start: RoutineDraft | 'new'; onClose: () => void }) {
  const [draft, setDraft] = useState(start === 'new' ? null : start)
  // The models, and the bots' clock for a new one.
  useEffect(() => { void useRoutines.getState().load() }, [])
  return draft ? <RoutineForm key={`${draft.from}:${draft.id}`} draft={draft} setDraft={setDraft} onClose={onClose} /> : <RoutineSentence onDraft={setDraft} onClose={onClose} />
}

function RoutineSentence({ onDraft, onClose }: { onDraft: (d: RoutineDraft) => void; onClose: () => void }) {
  const colors = useColors()
  const s = useStyles()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const gone = useRef(false)
  useEffect(() => { gone.current = false; return () => { gone.current = true } }, [])
  const suggest = async () => {
    if (!text.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const { routine } = await hub.rest<{ routine: Suggested }>('/api/routines/suggest', suggestBody(text))
      if (gone.current) return
      haptic('success')
      onDraft(draftFrom(routine))
    } catch (e) {
      if (!gone.current) { setError((e as Error).message); setBusy(false) }
    }
  }
  const byHand = () => {
    const bots = useGroove.getState().bots
    onDraft({ ...emptyDraft(homeBot(bots)?.profile ?? bots[0]?.profile), prompt: text.trim() })
  }
  return (
    <Sheet title="New routine" onClose={onClose} contentStyle={s.content}>
      <Text style={s.question}>What should happen, and when?</Text>
      <TextInput style={s.prompt} value={text} onChangeText={setText} multiline autoFocus editable={!busy} maxLength={600} textAlignVertical="top"
        placeholder="Every Friday at 17:00, give me 5 video ideas from this week’s fights" placeholderTextColor={colors.text4} keyboardAppearance={colors.scheme} />
      <Text style={s.note}>One sentence is enough. You see the bot, the time and the model before anything is made.</Text>
      {!!error && <Text style={s.error}>{error}</Text>}
      <PressScale style={[s.big, (busy || !text.trim()) && s.dim]} disabled={busy || !text.trim()} onPress={() => void suggest()} accessibilityRole="button">
        <Text style={s.bigText}>{busy ? 'Finding the right bot…' : 'Continue'}</Text>
      </PressScale>
      <PressScale style={s.plain} onPress={byHand} accessibilityRole="button"><Text style={s.plainText}>Fill it in myself</Text></PressScale>
    </Sheet>
  )
}

function Chip({ on, label, onPress, disabled, left, small }: { on: boolean; label: string; onPress: () => void; disabled?: boolean; left?: ReactNode; small?: string }) {
  const s = useStyles()
  return (
    <PressScale style={[s.chip, on && s.chipOn, disabled && s.dim]} disabled={disabled} accessibilityRole="button" accessibilityState={{ selected: on }}
      onPress={() => { haptic('selection'); onPress() }}>
      {left}
      <Text style={[s.chipText, on && s.chipTextOn]} numberOfLines={1}>{label}</Text>
      {small ? <Text style={[s.chipSmall, on && s.chipTextOn]}>{small}</Text> : null}
    </PressScale>
  )
}

function RoutineForm({ draft: d, setDraft, onClose }: { draft: RoutineDraft; setDraft: (d: RoutineDraft) => void; onClose: () => void }) {
  const colors = useColors()
  const s = useStyles()
  const data = useRoutines((st) => st.data)
  const bots = useGroove((st) => st.bots)
  const name = (profile: string) => bots.find((b) => b.profile === profile)?.name ?? profile
  const [first] = useState(d.best || d.profile)
  const [picks] = useState(() => whenPicks(d))
  const [allBots, setAllBots] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const put = (patch: Partial<RoutineDraft>) => setDraft({ ...d, ...patch })

  const order = botOrder(bots, first)
  const shown = allBots ? order : order.filter((b, i) => i < 4 || b.profile === d.profile)
  const same = d.same && data?.routines.find((r) => r.id === d.same!.id && r.profile === d.same!.profile)
  const note = botNote(d, name)

  const work = async (job: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try { await job(); haptic('success'); onClose() } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  const save = () => {
    if (busy) return
    const made = saveBody(d, data?.offset)
    if ('missing' in made) setError(made.missing)
    else void work(() => useRoutines.getState().save(made.body))
  }
  const drop = () => Alert.alert(`Delete ${d.name || 'this routine'}?`, 'It stops running.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => void work(() => useRoutines.getState().remove({ id: d.id!, profile: d.from })) },
  ])
  return (
    <Sheet title={d.id ? 'Edit routine' : 'New routine'} onClose={onClose} contentStyle={s.content}
      right={<SheetAction label={d.id ? 'Save' : 'Create'} onPress={save} busy={busy} />}>
      {!!error && <Text style={s.error}>{error}</Text>}
      {same && (
        <View style={s.same}>
          <Text style={s.sameText}>{name(same.profile)} already has “{same.name}”, which does much the same.</Text>
          <Chip on={false} label="Open it" onPress={() => setDraft(draftOf(same))} />
        </View>
      )}
      <View>
        <Label>Name</Label>
        <TextInput style={s.input} value={d.name} onChangeText={(v) => put({ name: v })} placeholder="Morning briefing" placeholderTextColor={colors.text4}
          keyboardAppearance={colors.scheme} maxLength={80} autoCapitalize="sentences" accessibilityLabel="Name" />
      </View>
      <View>
        <Label>What to do</Label>
        <TextInput style={s.prompt} value={d.prompt} onChangeText={(v) => put({ prompt: v })} multiline textAlignVertical="top" accessibilityLabel="What to do"
          placeholder="Check my calendar and to-dos, then give me a short brief for today." placeholderTextColor={colors.text4} keyboardAppearance={colors.scheme} />
      </View>
      <View>
        <Label>Bot</Label>
        <View style={s.chips}>
          {shown.map((b) => (
            <Chip key={b.profile} on={d.profile === b.profile} label={b.name} small={d.best === b.profile ? 'best fit' : undefined} left={<Avatar bot={b} size={22} />}
              disabled={d.tied && b.profile !== d.profile} onPress={() => put({ profile: b.profile })} />
          ))}
          {!allBots && !d.tied && shown.length < order.length && <Chip on={false} label="More" onPress={() => setAllBots(true)} />}
        </View>
        {!!note && <Text style={s.note}>{note}</Text>}
      </View>
      <WhenField d={d} picks={picks} put={put} />
      <View>
        <Label>Model</Label>
        <View style={s.chips}>
          <Chip on={!d.model} label="Automatic" onPress={() => put({ model: null })} />
          {modelPicks(data, d.model).map((m) => <Chip key={m.model} on={d.model?.model === m.model} label={modelLabel(m.model)} onPress={() => put({ model: m })} />)}
        </View>
        <Text style={s.note}>{modelNote(d, data, name(d.profile), modelLabel)}</Text>
      </View>
      {d.id && (
        <PressScale style={s.delete} onPress={drop} disabled={busy} accessibilityRole="button" accessibilityLabel="Delete routine">
          <Icon name="trash" size={15} color={colors.danger} />
          <Text style={s.deleteText}>Delete routine</Text>
        </PressScale>
      )}
    </Sheet>
  )
}

/** Quick picks, or any days at any time. */
function WhenField({ d, picks, put }: { d: RoutineDraft; picks: string[]; put: (patch: Partial<RoutineDraft>) => void }) {
  const colors = useColors()
  const s = useStyles()
  const [other, setOther] = useState(!d.when)
  const [days, setDays] = useState<number[]>(() => readWhen(d.when)?.days ?? [])
  const [time, setTime] = useState(() => readWhen(d.when)?.time ?? '')
  const custom = (list: number[], at: string) => {
    setDays(list)
    setTime(at)
    put({ when: writeWhen(list, at) ?? '' })
  }
  const openOther = () => {
    const now = readWhen(d.when)
    setOther(true)
    custom(now?.days ?? days, now?.time || time || '09:00')
  }
  const flip = (n: number) => {
    haptic('selection')
    const all = days.length ? days : DAYS.map(([x]) => x)
    const next = all.includes(n) ? all.filter((x) => x !== n) : [...all, n]
    custom(next.length === 7 ? [] : next.length ? next : [n], time)
  }
  return (
    <View>
      <Label>When</Label>
      <View style={s.chips}>
        {picks.map((when) => <Chip key={when} on={!other && d.when === when} label={sayWhen(when)} onPress={() => { setOther(false); put({ when }) }} />)}
        <Chip on={other} label="Other" onPress={openOther} />
      </View>
      {other && (
        <View style={s.other}>
          <View style={s.days}>
            {DAYS.map(([n, letter, full]) => {
              const on = !days.length || days.includes(n)
              return (
                <PressScale key={n} style={[s.day, on && s.chipOn]} onPress={() => flip(n)} accessibilityRole="button" accessibilityLabel={full} accessibilityState={{ selected: on }}>
                  <Text style={[s.chipText, on && s.chipTextOn]}>{letter}</Text>
                </PressScale>
              )
            })}
          </View>
          <View style={s.timeRow}>
            <TextInput style={[s.input, s.time]} value={time} onChangeText={(v) => custom(days, v)} placeholder="09:00" placeholderTextColor={colors.text4}
              keyboardType="numbers-and-punctuation" keyboardAppearance={colors.scheme} maxLength={5} selectTextOnFocus accessibilityLabel="Time" />
            <Text style={[s.note, s.timeNote]}>{d.when ? sayWhen(d.when) : 'Type a time like 09:00.'}</Text>
          </View>
        </View>
      )}
      {d.theirClock && !other && d.when === d.was?.when && <Text style={s.note}>This time is on the clock of the computer the bots run on.</Text>}
    </View>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  content: { padding: 16, paddingBottom: 40, gap: 4 },
  question: { color: colors.text, fontFamily: font.medium, fontSize: 18, marginLeft: 4, marginBottom: 10 },
  note: { color: colors.text3, fontFamily: font.text, fontSize: 14, lineHeight: 19, paddingHorizontal: 4, marginTop: 8 },
  error: { color: colors.danger, fontSize: 14, lineHeight: 19, textAlign: 'center', marginTop: 8 },
  input: { backgroundColor: colors.group, borderRadius: 18, paddingHorizontal: 16, height: 50, color: colors.text, fontFamily: font.text, fontSize: 16.5 },
  prompt: { backgroundColor: colors.group, borderRadius: 22, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14, minHeight: 110, color: colors.text, fontFamily: font.text, fontSize: 16.5, lineHeight: 23 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 40, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderRadius: 20, backgroundColor: colors.group },
  chipOn: { backgroundColor: colors.text },
  chipText: { color: colors.text, fontFamily: font.medium, fontSize: 15 },
  chipSmall: { color: colors.text3, fontFamily: font.text, fontSize: 13, opacity: 0.8 },
  chipTextOn: { color: colors.onPrimary },
  dim: { opacity: 0.45 },
  other: { marginTop: 12, gap: 12 },
  days: { flexDirection: 'row', gap: 6 },
  day: { flex: 1, height: 42, borderRadius: 14, backgroundColor: colors.group, alignItems: 'center', justifyContent: 'center' },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  time: { width: 96, textAlign: 'center', fontVariant: ['tabular-nums'] },
  timeNote: { flex: 1, marginTop: 0 },
  same: { backgroundColor: colors.surface, borderRadius: 22, padding: 16, gap: 12, alignItems: 'flex-start' },
  sameText: { color: colors.text, fontFamily: font.text, fontSize: 15, lineHeight: 21 },
  big: { height: 52, borderRadius: 26, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  bigText: { color: colors.onPrimary, fontFamily: font.semibold, fontSize: 17, fontWeight: '600' },
  plain: { height: 46, alignItems: 'center', justifyContent: 'center' },
  plainText: { color: colors.text2, fontFamily: font.medium, fontSize: 16 },
  delete: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 48, borderRadius: 24, backgroundColor: colors.group, marginTop: 24 },
  deleteText: { color: colors.danger, fontSize: 16, fontWeight: '500' },
}))
