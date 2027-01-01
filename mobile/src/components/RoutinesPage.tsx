/**
 * The Routines tab (KHA-164, Owner 25 Dec 2026; it took the Canvas's place): what every bot does on a schedule, in the
 * same groups as on the Mac. What failed is on top with a big Run now; the others have a small play button. A tap opens
 * the editor (app/routine.tsx). The list and its words are shared: app/src/lib/routinesPage.ts.
 */
import { memo } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import { router } from 'expo-router'
import { LinearGradient } from 'expo-linear-gradient'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { groupRoutines, needsLook, noteOf, ownWhen, sayWhenShort, sumLine, type RoutineRow } from '@shared/lib/routinesPage'
import { useGroove } from '../lib/store'
import { useRoutines } from '../lib/routinesLive'
import { haptic } from '../lib/haptics'
import { Avatar } from './Avatar'
import { Card, Label } from './Grouped'
import { GlassButton } from './GlassButton'
import { Icon } from './Icon'
import { PressScale } from './Motion'
import { SkeletonRows } from './Skeleton'
import { dockTop } from './TabBar'
import { font, size, themedStyles, useColors } from '../theme'

/** Draws again for its own changes only, not each time the main screen does (KHA-159). */
export const RoutinesPage = memo(function RoutinesPage() {
  const s = useStyles()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const data = useRoutines((st) => st.data)
  const error = useRoutines((st) => st.error)
  const late = useRoutines((st) => st.late)
  const bots = useGroove((st) => st.bots)
  const groups = groupRoutines(data?.routines ?? [])
  const failed = data?.failed.map((p) => bots.find((b) => b.profile === p)?.name ?? p) ?? []
  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + 66, paddingHorizontal: 16, paddingBottom: dockTop(insets.bottom) + 28 }} showsVerticalScrollIndicator={false}>
        {!!error && <Text style={s.error}>{error}</Text>}
        {late && <Text style={s.empty}>{data ? 'Your computer is slow to answer. This is the last list.' : 'Your computer is slow to answer. Trying again…'}</Text>}
        {!data && <SkeletonRows face={40} rows={4} />}
        {data && !groups.length && <Text style={s.empty}>No routines yet. Tap + and say what should happen, and when.</Text>}
        {groups.map((g) => (
          <View key={g.name}>
            <Label>{g.name}</Label>
            <Card>{g.rows.map((r) => <RoutineLine key={`${r.profile}:${r.id}`} r={r} />)}</Card>
          </View>
        ))}
        {failed.length > 0 && <Text style={s.empty}>Could not read the routines of {failed.join(', ')}.</Text>}
      </ScrollView>
      <LinearGradient colors={[colors.bg, colors.bg, colors.bg + '00']} locations={[0, 0.7, 1]} style={[s.fade, { height: insets.top + 72 }]} pointerEvents="none" />
      <View style={[s.top, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
        <View pointerEvents="none">
          <Text style={s.title} accessibilityRole="header">Routines</Text>
          {!!data?.routines.length && <Text style={s.sum}>{sumLine(data.routines)}</Text>}
        </View>
        <GlassButton icon="plus" label="New routine" onPress={() => router.push('/routine')} />
      </View>
    </View>
  )
})

function RoutineLine({ r }: { r: RoutineRow }) {
  const s = useStyles()
  const colors = useColors()
  const bot = useGroove((st) => st.bots.find((b) => b.profile === r.profile))
  const run = useRoutines((st) => st.run)
  const toggle = useRoutines((st) => st.toggle)
  const dismiss = useRoutines((st) => st.dismiss)
  const name = bot?.name ?? r.profile
  const note = noteOf(r, name)
  const bad = needsLook(r)
  const start = () => { haptic('success'); void run(r) }
  const tone = { bad: colors.danger, busy: colors.text, good: colors.success, plain: colors.text3 }[note.tone]
  return (
    <View style={s.row}>
      <View style={s.line}>
        <Pressable style={({ pressed }) => [s.main, !r.enabled && s.off, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={`Edit ${r.name}`}
          onPress={() => { haptic('selection'); router.push({ pathname: '/routine', params: { profile: r.profile, id: r.id } }) }}>
          {bot && <Avatar bot={bot} size={40} />}
          <View style={s.body}>
            <Text style={s.name} numberOfLines={1}>{r.name}</Text>
            <Text style={s.sub} numberOfLines={1}>{name} · {sayWhenShort(ownWhen(r).when)}</Text>
            {!bad && <Text style={[s.sub, { color: tone }]} numberOfLines={2}>{note.text}</Text>}
          </View>
        </Pressable>
        {r.running ? <View style={s.play}><ActivityIndicator color={colors.text2} /></View>
          : !bad && (
            <PressScale style={s.play} scaleTo={0.9} hitSlop={4} onPress={start} accessibilityRole="button" accessibilityLabel={`Run ${r.name} now`}>
              <Icon name="play.fill" size={14} color={colors.text} />
            </PressScale>
          )}
        <Switch value={r.enabled} onValueChange={(on) => { haptic('selection'); void toggle(r, on) }} accessibilityLabel={`${r.name} on or off`} />
      </View>
      {bad && (
        <View style={s.failed}>
          <Text style={[s.sub, { color: tone, flex: 1 }]}>{note.text}</Text>
          <Pressable hitSlop={10} style={({ pressed }) => [s.clear, pressed && { opacity: 0.5 }]} onPress={() => { haptic('selection'); void dismiss(r) }} accessibilityRole="button" accessibilityLabel={`Clear the error of ${r.name}`}>
            <Icon name="xmark" size={12} color={colors.text2} />
          </Pressable>
        </View>
      )}
      {bad && (
        <PressScale style={s.run} onPress={start} accessibilityRole="button" accessibilityLabel={`Run ${r.name} now`}>
          <Icon name="play.fill" size={14} color={colors.onPrimary} />
          <Text style={s.runText}>Run now</Text>
        </PressScale>
      )}
    </View>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  fade: { position: 'absolute', top: 0, left: 0, right: 0 },
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 20, paddingRight: size.edge },
  title: { color: colors.text, fontFamily: font.semibold, fontSize: 24, fontWeight: '600' },
  sum: { color: colors.text3, fontFamily: font.text, fontSize: 13.5 },
  empty: { color: colors.text3, textAlign: 'center', marginTop: 40, fontSize: 15, lineHeight: 21, paddingHorizontal: 24 },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center', marginTop: 8 },
  row: { paddingHorizontal: 16, paddingVertical: 13, gap: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 13 },
  off: { opacity: 0.6 },
  body: { flex: 1, gap: 2 },
  name: { color: colors.text, fontFamily: font.medium, fontSize: 16.5 },
  sub: { color: colors.text3, fontFamily: font.text, fontSize: 13.5, lineHeight: 18 },
  play: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center' },
  failed: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  clear: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center' },
  run: { height: 44, borderRadius: 22, backgroundColor: colors.text, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  runText: { color: colors.onPrimary, fontFamily: font.semibold, fontSize: 16, fontWeight: '600' },
}))
