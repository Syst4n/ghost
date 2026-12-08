/** Ghost Bot on the PC, from the iPhone's Settings > About (Owner, 8 Dec 2026: show that a new version is available and
 *  what the version is, with one button to download it and one to install and rebuild it on the PC). The same steps
 *  and lines as the PC's own Settings > About; the logic is shared (`@shared/lib/codeUpdates`), the hub does the work. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Platform, StyleSheet, Text, View } from 'react-native'
import { isUpdating, updateStep, type CodeUpdate, type UpdateAction } from '@shared/lib/codeUpdates'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { Card, Label, Row } from './Grouped'
import { Icon } from './Icon'
import { font, useColors, themedStyles } from '../theme'

const ROUTE: Record<UpdateAction, string> = {
  check: '/api/code-update?check=1', download: '/api/code-update/download', apply: '/api/code-update/apply',
  rebuild: '/api/code-update/apply', 'restart-hub': '/api/code-update/restart',
}
// Short, so the three fit on a phone (the PC says Install and rebuild).
const STAGES = ['Download', 'Install', 'Restart'] as const

export function PcUpdate() {
  const colors = useColors()
  const s = useStyles()
  const conn = useGroove((st) => st.conn)
  const [view, setView] = useState<CodeUpdate>()
  const [error, setError] = useState('')
  const [action, setAction] = useState<UpdateAction>()
  // An install or a hub restart is running. The hub restarts at the end, so failed reads are expected until it's back.
  const [waiting, setWaiting] = useState(false)
  const waitingNow = useRef(false)
  waitingNow.current = waiting

  const read = useCallback(async () => {
    try {
      const next = await hub.rest<CodeUpdate>('/api/code-update')
      setView(next)
      setError('')
      if (!isUpdating(next)) setWaiting(false)
    } catch (e) {
      if (!waitingNow.current) setError((e as Error).message)
    }
  }, [])
  useEffect(() => {
    if (conn !== 'open' && conn !== 'demo') return
    void read()
    return hub.on((event) => { if (event.type === 'code-update') void read() })
  }, [conn, read])
  const busy = waiting || isUpdating(view)
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => void read(), 2000)
    return () => clearInterval(timer)
  }, [busy, read])

  const run = async (next: UpdateAction) => {
    setAction(next)
    setError('')
    try {
      const got = await hub.rest<CodeUpdate>(ROUTE[next], next === 'check' ? undefined : {})
      setView(got)
      if ((next === 'apply' || next === 'restart-hub') && isUpdating(got)) setWaiting(true)
      haptic(next === 'check' ? 'selection' : 'success')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setAction(undefined)
    }
  }

  const computer = view?.platform === 'darwin' ? 'Mac' : 'PC'
  const step = updateStep(view, { error, waiting, computer })
  const target = view?.targetVersion || view?.downloaded?.version
  // Installing and restarting change the PC, so the phone asks once (a tap in a list is easy to make by mistake).
  const go = (next: UpdateAction) => {
    const ask = next === 'apply'
      ? [`Install ${target ? `version ${target}` : 'the update'} on your ${computer}?`,
        `Your ${computer} gets the new code and rebuilds Ghost Bot, then the hub restarts once no bot is replying. Your chats and settings stay.`, 'Install']
      : next === 'restart-hub'
        ? ['Restart the hub?', `Ghost Bot on your ${computer} restarts once no bot is replying. This app reconnects by itself.`, 'Restart']
        : null
    if (!ask || Platform.OS !== 'ios') return void run(next)
    Alert.alert(ask[0], ask[1], [{ text: 'Cancel', style: 'cancel' }, { text: ask[2], onPress: () => void run(next) }])
  }
  const long = step.line.length > 90

  return (
    <>
      <Label>{`Ghost Bot on your ${computer}`}</Label>
      <Card icons>
        <Row icon="desktopcomputer" iconColor="#5ac8fa" title={`Ghost Bot ${view?.version ?? ''}`.trim()} subtitle={step.line} chevron={false}
          right={busy || action ? <ActivityIndicator color={colors.text3} />
            : step.label ? <Text style={step.quiet ? s.quiet : step.problem ? s.problem : s.link}>{step.label}</Text> : undefined}
          onPress={!busy && !action && step.action ? () => go(step.action!) : undefined} />
        {step.stage ? (
          <View style={s.steps} accessibilityLabel={`Step ${step.stage} of 3: ${STAGES[step.stage - 1]}`}>
            {STAGES.map((label, i) => {
              const n = i + 1
              const done = n < step.stage!
              const now = n === step.stage
              return (
                <View key={label} style={s.step}>
                  <View style={[s.dot, done && s.dotDone, now && s.dotNow]}>
                    {done ? <Icon name="checkmark" size={10} color={colors.onPrimary} />
                      : <Text style={[s.dotText, now && s.dotTextNow]}>{n}</Text>}
                  </View>
                  <Text style={[s.stepText, now && s.stepTextNow]} numberOfLines={1}>{label}</Text>
                </View>
              )
            })}
          </View>
        ) : null}
        {!busy && view?.available && view.changes?.length ? (
          <Row title={`What’s new in ${target ?? 'the new version'}`} subtitle={view.changes.slice(0, 3).join(' · ')} chevron={false} />
        ) : null}
        {busy && view?.status.done?.length ? (
          <Row title="Done so far" subtitle={view.status.done.filter(Boolean).join(' · ')} chevron={false} />
        ) : null}
      </Card>
      {long ? <Text style={[s.note, step.problem && s.noteProblem]} selectable>{step.line}</Text> : null}
      {view?.iphoneRebuild && view.available ? <Text style={s.note}>This version also needs a new iPhone build from the Mac.</Text> : null}
    </>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  link: { color: '#0a84ff', fontFamily: font.semibold, fontSize: 16.5, fontWeight: '600' },
  problem: { color: colors.danger, fontFamily: font.semibold, fontSize: 16.5, fontWeight: '600' },
  quiet: { color: colors.text3, fontFamily: font.text, fontSize: 15 },
  steps: { flexDirection: 'row', paddingHorizontal: 18, paddingVertical: 12, gap: 8 },
  step: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.control },
  dotDone: { backgroundColor: colors.text },
  dotNow: { backgroundColor: '#0a84ff' },
  dotText: { color: colors.text3, fontFamily: font.semibold, fontSize: 11, fontWeight: '600' },
  dotTextNow: { color: '#fff' },
  stepText: { flexShrink: 1, color: colors.text3, fontFamily: font.text, fontSize: 12.5 },
  stepTextNow: { color: colors.text, fontFamily: font.semibold, fontWeight: '600' },
  note: { color: colors.text3, fontFamily: font.text, fontSize: 13, lineHeight: 18, marginHorizontal: 18, marginTop: -8 },
  noteProblem: { color: colors.danger },
}))
