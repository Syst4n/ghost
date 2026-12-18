/**
 * Threads on the iPhone (KHA-79): the first page the app opens on, like the Threads page on the Mac and PC
 * (app/src/components/TasksPage.tsx). Each bot's latest request and each of its threads is a row, grouped
 * Needs you / Working / Waiting / Archived (the rules are shared: app/src/lib/tasks.ts). A tap opens the thread's chat
 * over the pages. The box at the bottom starts a new thread with the bot picked in its chip.
 */
import { useEffect, useMemo, useState } from 'react'
import { ActionSheetIOS, Alert, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { KeyboardStickyView } from 'react-native-keyboard-controller'
import { LinearGradient } from 'expo-linear-gradient'
import { router } from 'expo-router'
import { homeBot } from '@shared/lib/home'
import { warmProfiles } from '@shared/lib/startup'
import { canDismiss, groupTasks, questionsToSkip, SECTION_LABEL, taskOf, taskStatusText, taskTitle, threadTaskOf, workingStatus, type BotTask, type TaskSection } from '@shared/lib/tasks'
import type { Bot } from '@shared/types'
import { loadChat, useGroove } from '../lib/store'
import { useApprovals } from '../lib/approvals'
import { confirmDeleteThread, endThread, reopenThread, threadKey, useThreads } from '../lib/threads'
import { haptic } from '../lib/haptics'
import { whenIdle } from '../lib/idle'
import { useTaskDismiss } from '../lib/taskDismiss'
import { keepThreadStates, useThreadStates } from '../lib/threadStates'
import { initials } from '../lib/initials'
import { shortWhen } from '../lib/when'
import { useDayTick } from '../lib/dayTick'
import { useLiveActivity } from '../lib/liveActivity'
import { Avatar } from './Avatar'
import { GlassButton } from './GlassButton'
import { Glass } from './Glass'
import { Icon } from './Icon'
import { PressScale } from './Motion'
import { UsageMeter } from './UsageMeter'
import { DockBackdrop } from './TabBar'
import { OptionalRecorder } from './Composer'
import { size, themedStyles, useColors } from '../theme'

/** Thread chats waiting in the background queue, so a list change doesn't queue them twice. */
const queuedThreads = new Set<string>()

const BUSY = new Set(['sending', 'thinking', 'streaming', 'stopping'])

/** Every visible bot's tasks: the latest request in its chat, and each of its threads. Same rules as the Mac. */
export function useThreadTasks(): BotTask[] {
  const bots = useGroove((s) => s.bots)
  const chats = useGroove((s) => s.chats)
  const approvals = useApprovals((s) => s.list)
  const threads = useThreads((s) => s.byProfile)
  const dismissed = useTaskDismiss((s) => s.keys)
  const kept = useThreadStates((s) => s.states)
  // Thread chats load in the background, so their state shows in the list (and on the dock's badge).
  // Two at a time, once the first screen has settled: loading every thread at once at launch kept the phone busy
  // for a moment, so the first taps and scrolls lagged (KHA-86, Owner, 10 Dec 2026: "kind of lags in the beginning").
  useEffect(() => {
    const keys = bots.flatMap((b) => (threads[b.profile] ?? [])
      // Ended and archived threads load when you open them, so a long Done list costs nothing up front.
      .filter((t) => !t.archived && !t.done)
      .map((t) => threadKey(b.profile, t.id)))
      .filter((key) => !queuedThreads.has(key) && !useGroove.getState().chats[key])
    if (!keys.length) return
    keys.forEach((key) => queuedThreads.add(key))
    let started = false
    const cancel = whenIdle(() => {
      started = true
      void warmProfiles(keys, loadChat, 2).finally(() => keys.forEach((key) => queuedThreads.delete(key)))
    })
    return () => {
      cancel()
      if (!started) keys.forEach((key) => queuedThreads.delete(key))
    }
  }, [bots, threads])
  return useMemo(() => bots.filter((b) => !b.hidden).flatMap((b) => {
    const waiting = approvals.filter((a) => a.profile === b.profile).length
    const own = threads[b.profile] ?? []
    // A hub approval ("send this email?") belongs to the thread that is working, else to the bot's chat.
    const busy = [...own].reverse().find((t) => BUSY.has(chats[threadKey(b.profile, t.id)]?.status ?? 'idle'))
    const list = own.map((t) => {
      const key = threadKey(b.profile, t.id)
      const task = threadTaskOf({ key, title: t.title, created: t.created, done: t.done }, chats[key], busy?.id === t.id ? waiting : 0)
      // Not loaded yet: the state it had last time, so it starts in its own group instead of Waiting.
      return !chats[key]?.loaded && kept[key] ? { ...task, state: kept[key] } : task
    })
    const main = taskOf(chats[b.profile], busy ? 0 : waiting)
    // "Don't answer" on the bot's own chat takes it off the list until a new message (KHA-89).
    return main && !dismissed.has(main.key) ? [main, ...list] : list
  }), [bots, chats, approvals, threads, dismissed, kept])
}

/** Ended threads (Done on every device; the hub keeps `done`). A new message reopens one. */
function useEnded(): ReadonlySet<string> {
  const threads = useThreads((s) => s.byProfile)
  return useMemo(() => {
    const all = new Set<string>()
    for (const [profile, rows] of Object.entries(threads)) for (const t of rows) if (t.done && !t.archived) all.add(threadKey(profile, t.id))
    return all
  }, [threads])
}

/** The phone's groups: the shared ones, plus Done (ended threads) before Archived. A Done thread that is working
 *  again stays in Working. */
type Section = TaskSection | 'done'
const DONE_LABEL = 'Done'
function groupWithDone(tasks: BotTask[], archived: ReadonlySet<string>, ended: ReadonlySet<string>) {
  const isDone = (t: BotTask) => ended.has(t.key) && t.state !== 'working'
  const grouped: { section: Section; tasks: BotTask[] }[] = groupTasks(tasks.filter((t) => !isDone(t)), archived)
  // Answered threads and ended ones share the one Done group: two groups both keyed 'done' drew two Done headings and
  // made the list redraw rows in the wrong places (Contributor, 18 Dec 2026: "they start disappearing one by one").
  const answered = grouped.find((g) => g.section === 'done')?.tasks ?? []
  const rest = grouped.filter((g) => g.section !== 'done')
  const done = [...answered, ...tasks.filter(isDone)].sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0))
  if (!done.length) return rest
  const at = rest.findIndex((g) => g.section === 'archived')
  const group = { section: 'done' as Section, tasks: done }
  return at < 0 ? [...rest, group] : [...rest.slice(0, at), group, ...rest.slice(at)]
}

/** Archived threads, as the hub keeps them (every device). */
function useArchived(): ReadonlySet<string> {
  const threads = useThreads((s) => s.byProfile)
  return useMemo(() => {
    const all = new Set<string>()
    for (const [profile, rows] of Object.entries(threads)) for (const t of rows) if (t.archived) all.add(threadKey(profile, t.id))
    return all
  }, [threads])
}

/** "Don't answer" (KHA-89): skips the bot's open questions so it stops waiting, then ends the thread (Done on every
 *  device, stopping the bot if it is still on it), or takes a bot's own chat off the list on this phone. */
function dontAnswer(task: BotTask) {
  haptic('success')
  const { answer, stop } = useGroove.getState()
  for (const id of questionsToSkip(task)) void answer(task.chatKey, id, '')
  if (task.chatKey === task.profile) { useTaskDismiss.getState().dismiss(task.key); return }
  void endThread(task.chatKey, task.state === 'working' ? () => stop(task.chatKey) : undefined)
    .catch((e: Error) => Alert.alert('Not changed', e.message))
}

/** Re-renders every second while `on`, for the clock on a working row. */
function useSecondTick(on: boolean): number {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    if (!on) return
    setNow(Date.now() / 1000)
    const timer = setInterval(() => setNow(Date.now() / 1000), 1000)
    return () => clearInterval(timer)
  }, [on])
  return now
}

function TaskRow({ task, bot, archived, ended, onOpen }: { task: BotTask; bot: Bot; archived: boolean; ended: boolean; onOpen: (key: string) => void }) {
  useDayTick()
  const s = useStyles()
  const colors = useColors()
  const thread = task.chatKey !== task.profile
  const waits = task.state === 'approval' || task.state === 'question'
  // A working thread says what the bot is doing now (KHA-91), else the usual status words.
  const live = !!task.live && !archived
  const status = live ? task.live! : taskStatusText(task)
  // While it works, the corner shows its progress through its own steps and how long it has been on it
  // ("2 of 5 · 3m") instead of when it started (live task status, KHA-91 follow-up).
  const now = useSecondTick(live)
  const clock = live ? workingStatus(task, now) : ''
  const skippable = canDismiss({ state: task.state, done: ended })
  const actions = () => {
    if (!thread) {
      if (!skippable) return
      haptic('hold')
      if (Platform.OS === 'ios') {
        ActionSheetIOS.showActionSheetWithOptions({ options: ["Don't answer", 'Cancel'], cancelButtonIndex: 1, title: taskTitle(task, 60) },
          (i) => { if (i === 0) dontAnswer(task) })
      } else dontAnswer(task)
      return
    }
    const id = task.chatKey.slice(task.profile.length + 1)
    const store = useThreads.getState()
    const fail = (e: Error) => Alert.alert('Not changed', e.message)
    const ok = () => haptic('success')
    const archive = () => void store.update(task.profile, id, { archived: !archived }).then(ok).catch(fail)
    const busy = task.state === 'working'
    const end = () => void (ended ? reopenThread(task.chatKey)
      : endThread(task.chatKey, busy ? () => useGroove.getState().stop(task.chatKey) : undefined)).then(ok).catch(fail)
    const remove = () => confirmDeleteThread(task.chatKey)
    haptic('hold')
    if (Platform.OS === 'ios') {
      const options = [...(skippable ? ["Don't answer"] : []), ended ? 'Reopen thread' : 'End thread', archived ? 'Unarchive' : 'Archive', 'Delete', 'Cancel']
      const run = [...(skippable ? [() => dontAnswer(task)] : []), end, archive, remove]
      ActionSheetIOS.showActionSheetWithOptions({
        options, destructiveButtonIndex: options.length - 2, cancelButtonIndex: options.length - 1, title: taskTitle(task, 60),
      }, (i) => run[i]?.())
    } else end()
  }
  return (
    <PressScale onPress={() => { haptic('selection'); onOpen(task.chatKey) }} onLongPress={thread || skippable ? actions : undefined} delayLongPress={380}
      style={s.row} accessibilityRole="button" accessibilityLabel={`${taskTitle(task)}, ${bot.name}, ${status}`}
      accessibilityActions={thread ? [{ name: 'longpress', label: skippable ? "Don't answer, end, archive or delete" : 'End, archive or delete' }]
        : skippable ? [{ name: 'longpress', label: "Don't answer" }] : undefined}
      onAccessibilityAction={actions}>
      <Avatar bot={bot} size={40} />
      <View style={s.rowBody}>
        <View style={s.rowTop}>
          <Text style={s.rowTitle} numberOfLines={1}>{taskTitle(task)}</Text>
          {clock ? <Text style={[s.rowTime, s.rowClock]}>{clock}</Text> : task.ts ? <Text style={s.rowTime}>{shortWhen(task.ts)}</Text> : null}
        </View>
        <View style={s.rowBottom}>
          {!thread && <Icon name="bubble.left" size={11} color={colors.text4} />}
          <Text style={s.rowBot} numberOfLines={1}>{bot.name}</Text>
          <Text style={[s.rowStatus, waits && s.rowWaits, task.state === 'failed' && s.rowFailed]} numberOfLines={1}>· {status}</Text>
        </View>
      </View>
      {skippable && !archived && (
        <Pressable onPress={() => dontAnswer(task)} hitSlop={10} style={s.skip} accessibilityRole="button" accessibilityLabel="Don't answer">
          <Icon name="xmark" size={11} color={colors.text3} />
        </Pressable>
      )}
    </PressScale>
  )
}

/** The box at the bottom: a bot chip and the first message of a new thread. */
function StartBox({ lift, bots, onStarted }: { lift: number; bots: Bot[]; onStarted: (key: string) => void }) {
  const s = useStyles()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const main = homeBot(bots)
  const [picked, setPicked] = useState<string | null>(null)
  const bot = bots.find((b) => b.profile === picked) ?? main ?? bots[0]
  const [text, setText] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [height, setHeight] = useState(64)
  const [recording, setRecording] = useState(false)
  // Typed, or spoken with the mic (KHA-87: voice can start a thread too).
  const start = async (words = text) => {
    const value = words.trim()
    if (!value || !bot || busy) return
    setBusy(true)
    haptic('light')
    try {
      const key = await useThreads.getState().create(bot.profile, value)
      setText('')
      useGroove.getState().openChat(key)
      useGroove.getState().send(key, value)
      onStarted(key)
    } catch (e) {
      Alert.alert('Thread not started', (e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const typed = text.trim().length > 0
  if (!bot) return null
  return (
    <>
      <DockBackdrop height={lift + height - 8} />
      <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom - 8 + lift }} style={[s.dock, { bottom: lift }]}>
        <View style={[s.startWrap, { paddingBottom: Math.max(insets.bottom, 10) }]} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
          {choosing && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={s.pickRow}>
              {bots.map((b) => (
                <Pressable key={b.profile} onPress={() => { haptic('selection'); setPicked(b.profile); setChoosing(false) }} style={s.pick}
                  accessibilityRole="button" accessibilityLabel={`Start with ${b.name}`} accessibilityState={{ selected: b.profile === bot.profile }}>
                  <View style={[s.pickRing, b.profile === bot.profile && { borderColor: colors.text }]}><Avatar bot={b} size={40} /></View>
                  <Text style={s.pickName} numberOfLines={1}>{b.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
          <Glass style={s.startBox} interactive>
            {!recording && (
              <Pressable onPress={() => { haptic('selection'); setChoosing(!choosing) }} style={s.chip} hitSlop={6}
                accessibilityRole="button" accessibilityLabel={`Start the thread with ${bot.name}. Change bot`}>
                <Avatar bot={bot} size={22} />
                <Text style={s.chipName} numberOfLines={1}>{bot.name}</Text>
                <Icon name={choosing ? 'chevron.down' : 'chevron.up'} size={10} color={colors.text3} />
              </Pressable>
            )}
            <TextInput style={[s.startInput, recording && s.startAway]} value={text} onChangeText={setText} placeholder="Start a new thread" placeholderTextColor={colors.text4}
              multiline keyboardAppearance={colors.scheme} submitBehavior="newline" accessibilityLabel="What do you want to get done?" />
            {/* The mic until you type; then Send takes its place (KHA-87). The recorder stays mounted while it records. */}
            {OptionalRecorder && (recording || !typed) && !busy ? (
              <View style={recording ? s.recording : null}>
                <OptionalRecorder accent={colors.text} onActive={setRecording}
                  onText={(t) => { setRecording(false); setText((cur) => (cur ? `${cur} ${t}` : t)) }}
                  onSend={(t) => { setRecording(false); void start(t) }} />
              </View>
            ) : (
              <Pressable onPress={() => void start()} disabled={!typed || busy} hitSlop={10} accessibilityRole="button" accessibilityLabel="Start thread"
                style={[s.send, { backgroundColor: typed && !busy ? colors.text : colors.subtle }]}>
                <Icon name="arrow.up" size={16} color={typed && !busy ? colors.bg : colors.text4} />
              </Pressable>
            )}
          </Glass>
        </View>
      </KeyboardStickyView>
    </>
  )
}

export function ThreadsPage({ lift, onOpen }: { lift: number; onOpen: (key: string) => void }) {
  const s = useStyles()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const bots = useGroove((st) => st.bots)
  const conn = useGroove((st) => st.conn)
  const userName = useGroove((st) => st.userName)
  const loaded = useThreads((st) => st.loaded)
  const tasks = useThreadTasks()
  const chats = useGroove((st) => st.chats)
  useEffect(() => {
    // A working state isn't kept: after a restart the turn is over, and the chat's own load says what it became.
    keepThreadStates(Object.fromEntries(tasks.filter((t) => t.chatKey !== t.profile && chats[t.chatKey]?.loaded && t.state !== 'working')
      .map((t) => [t.chatKey, t.state])))
  }, [tasks, chats])
  // The working bot in the Dynamic Island and on the lock screen (KHA-103).
  useLiveActivity(tasks, bots, useGroove((st) => st.startupReady))
  const archived = useArchived()
  const ended = useEnded()
  const groups = useMemo(() => groupWithDone(tasks, archived, ended), [tasks, archived, ended])
  // Done and Archived start folded (a count and a chevron); a tap opens them. Kept while the app stays open.
  const [unfolded, setUnfolded] = useState<ReadonlySet<Section>>(new Set())
  const foldable = (section: Section) => section === 'done' || section === 'archived'
  const toggle = (section: Section) => {
    haptic('selection')
    setUnfolded((v) => { const next = new Set(v); if (next.has(section)) next.delete(section); else next.add(section); return next })
  }
  const visible = useMemo(() => bots.filter((b) => !b.hidden), [bots])
  const byProfile = useMemo(() => new Map(bots.map((b) => [b.profile, b])), [bots])
  const label = (section: Section, n: number) => `${section === 'done' ? DONE_LABEL : SECTION_LABEL[section]}${n ? ` ${n}` : ''}`
  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + 64, paddingBottom: lift + 110 }} showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled">
        {groups.map((g) => {
          const fold = foldable(g.section)
          const open = !fold || unfolded.has(g.section)
          return (
            <View key={g.section}>
              <Pressable onPress={fold ? () => toggle(g.section) : undefined}
                style={s.sectionHead} accessibilityRole={fold ? 'button' : 'header'}
                accessibilityState={fold ? { expanded: open } : undefined}>
                <Text style={s.sectionName}>{label(g.section, g.tasks.length)}</Text>
                {fold && <Icon name={open ? 'chevron.down' : 'chevron.right'} size={12} color={colors.text4} />}
              </Pressable>
              {open && g.tasks.map((t) => {
                const bot = byProfile.get(t.profile)
                return bot ? <TaskRow key={t.key} task={t} bot={bot} archived={archived.has(t.key)} ended={ended.has(t.key)} onOpen={onOpen} /> : null
              })}
            </View>
          )
        })}
        {!groups.length && (
          <Text style={s.empty}>{conn === 'connecting' || (!loaded && conn === 'open') ? 'Loading threads…' : 'No threads yet. Ask a bot something below to start one.'}</Text>
        )}
      </ScrollView>
      <LinearGradient colors={[colors.bg, colors.bg + '00']} style={[s.fadeTop, { height: insets.top + 64 }]} pointerEvents="none" />
      <View style={[s.topBar, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
        <GlassButton text={initials(userName || 'Me')} label="Settings" onPress={() => router.push('/settings')} />
        <Text style={s.title} accessibilityRole="header">Threads</Text>
        <UsageMeter />
      </View>
      <StartBox lift={lift} bots={visible} onStarted={onOpen} />
    </View>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: size.edge, paddingBottom: 8 },
  title: { color: colors.text, fontSize: 17, fontWeight: '600' },
  fadeTop: { position: 'absolute', top: 0, left: 0, right: 0 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 6 },
  sectionName: { color: colors.text3, fontSize: 14, flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 9, minHeight: 62, backgroundColor: colors.bg },
  rowBody: { flex: 1, gap: 3 },
  rowTop: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  rowTitle: { color: colors.text, fontSize: 16, fontWeight: '500', flex: 1 },
  rowTime: { color: colors.text4, fontSize: 12 },
  rowClock: { fontVariant: ['tabular-nums'] },
  rowBottom: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  rowBot: { color: colors.text3, fontSize: 14, flexShrink: 0, maxWidth: '50%' },
  rowStatus: { color: colors.text3, fontSize: 14, flex: 1 },
  rowWaits: { color: colors.warn },
  skip: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.subtle },
  rowFailed: { color: '#f0605d' },
  empty: { color: colors.text3, textAlign: 'center', marginTop: 80, fontSize: 15, paddingHorizontal: 32 },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  startWrap: { paddingHorizontal: size.edge, paddingTop: 8, gap: 8 },
  startBox: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, minHeight: size.dock, borderRadius: size.dock / 2, paddingLeft: 6, paddingRight: 6, paddingVertical: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 36, paddingLeft: 4, paddingRight: 8, borderRadius: 18, backgroundColor: colors.subtle, maxWidth: 130 },
  chipName: { color: colors.text, fontSize: 14, fontWeight: '500', flexShrink: 1 },
  startInput: { flex: 1, color: colors.text, fontSize: 16, minHeight: 36, maxHeight: 120, paddingTop: 8, paddingBottom: 8 },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  startAway: { position: 'absolute', opacity: 0, width: 1, height: 1 },
  recording: { flex: 1, flexDirection: 'row' },
  pickRow: { gap: 14, paddingHorizontal: 4, paddingVertical: 4 },
  pick: { alignItems: 'center', gap: 4, width: 58 },
  pickRing: { borderRadius: 26, borderWidth: 2, borderColor: 'transparent', padding: 2 },
  pickName: { color: colors.text2, fontSize: 12 },
}))
