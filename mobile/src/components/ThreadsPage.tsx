/**
 * Threads on the iPhone (KHA-79): the first page the app opens on, like the Threads page on the Mac and PC
 * (app/src/components/TasksPage.tsx). Each bot's latest request and each of its threads is a row, grouped
 * Needs you / Working / Waiting / Archived (the rules are shared: app/src/lib/tasks.ts). A tap opens the thread's chat
 * over the pages.
 *
 * KHA-124: the page opens on the router (Beacon, "Who should I put to work?") with the threads at work as cards;
 * "All threads" shows the full list. The one box at the bottom goes to the router: no bot picker.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent, type TextInputInstance } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { LinearGradient } from 'expo-linear-gradient'
import { router } from 'expo-router'
import { plain } from '@shared/lib/chat'
import { canDismiss, groupTasks, questionsToSkip, SECTION_LABEL, taskStatusText, taskTitle, workingStatus, type BotTask, type TaskSection } from '@shared/lib/tasks'
import type { Bot } from '@shared/types'
import { useGroove } from '../lib/store'
import { useThreadTasks } from '../lib/threadTasks'
import { confirmDeleteThread, endThread, reopenThread, threadIdOf, threadKey, useThreads } from '../lib/threads'
import { haptic } from '../lib/haptics'
import { heldAt } from '../lib/heldAt'
import { flatRows, withPins, type Block } from '../lib/threadBlocks'
import { useThreadPins } from '../lib/threadPins'
import { HoldMenu, type HoldEntry } from './HoldMenu'
import { SkeletonRows } from './Skeleton'
import { SwipeRow, type SwipeAction } from './SwipeRow'
import { useTaskDismiss } from '../lib/taskDismiss'
import { keepThreadStates } from '../lib/threadStates'
import { initials } from '../lib/initials'
import { shortWhen } from '../lib/when'
import { useDayTick } from '../lib/dayTick'
import { useLiveActivity } from '../lib/liveActivity'
import { Avatar } from './Avatar'
import { GlassButton } from './GlassButton'
import { Icon } from './Icon'
import { PressScale } from './Motion'
import { UsageMeter } from './UsageMeter'
import { PullHint, usePullToSearch } from './PullSearch'
import { GhostLogo } from './GhostLogo'
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated'
import { softIn, softMove, softOut } from '../lib/soft'
import { Glass } from './Glass'
import { pickOffered, RouterAsked, RouterBox, RouterHero, RouterReply, RouterThinking, useMinute, useRoutinesSoon, WorkCard, type RouterNote } from './RouterHome'
import { routerHome, type RouterSuggestion } from '@shared/lib/routerHome'
import { Beacon } from './Beacon'
import { useRouter } from '../lib/router'
import { size, themedStyles, useColors } from '../theme'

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
  // made the list redraw rows in the wrong places (Owner, 18 Dec 2026: "they start disappearing one by one").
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

/** A bot's own chat can't be archived, so its row can only leave the list: it is back with your next message there. */
const canHide = (task: BotTask) => task.chatKey === task.profile && task.state !== 'working'
function hideRow(task: BotTask) {
  haptic('success')
  useThreadPins.getState().set(task.chatKey, false)
  useTaskDismiss.getState().dismiss(task.key)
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

// Draws again only when its own thread changes, not whenever another chat in the list does (KHA-159).
const TaskRow = memo(function TaskRow({ task, bot, archived, ended, pinned, onOpen, onHold }: {
  task: BotTask; bot: Bot; archived: boolean; ended: boolean; pinned: boolean; onOpen: (key: string) => void; onHold: (task: BotTask, at: number) => void
}) {
  useDayTick()
  const s = useStyles()
  const colors = useColors()
  const thread = task.chatKey !== task.profile
  const waits = task.state === 'approval' || task.state === 'question'
  // A working thread says what the bot is doing now (KHA-91), else the usual status words.
  const live = !!task.live && !archived
  const status = live ? task.live! : taskStatusText(task)
  const preview = task.answer ? plain(task.answer).replace(/\s+/g, ' ').trim().slice(0, 160) : ''
  // While it works, the corner shows its progress through its own steps and how long it has been on it
  // ("2 of 5 · 3m") instead of when it started (live task status, KHA-91 follow-up).
  const now = useSecondTick(live)
  const clock = live ? workingStatus(task, now) : ''
  const skippable = canDismiss({ state: task.state, done: ended })
  // A swipe must never also open the thread.
  const swiped = useRef(0)
  const quiet = () => Date.now() - swiped.current > 400
  const archive: SwipeAction = { label: archived ? 'Unarchive' : 'Archive', icon: archived ? 'tray.and.arrow.up' : 'archivebox', color: '#48484a', onPress: () => archiveThread(task, !archived) }
  const end: SwipeAction = { label: ended ? 'Reopen thread' : 'End thread', icon: ended ? 'arrow.uturn.backward' : 'checkmark', color: '#2f9e62', onPress: () => endOrReopen(task, ended) }
  const hide: SwipeAction = { label: 'Hide', icon: 'eye.slash', color: '#48484a', onPress: () => hideRow(task) }
  return (
    <SwipeRow pill={{ icon: pinned ? 'pin.slash.fill' : 'pin.fill', onPress: () => togglePin(task) }} actions={thread ? [archive, end] : canHide(task) ? [hide] : []}
      onDrag={() => { swiped.current = Date.now() }}>
    <PressScale onPress={() => { if (quiet()) { haptic('selection'); onOpen(task.chatKey) } }}
      onLongPress={(e) => { if (quiet()) { haptic('hold'); heldAt(e, (y) => onHold(task, y)) } }} delayLongPress={380}
      style={s.row} accessibilityRole="button" accessibilityLabel={`${taskTitle(task)}, ${bot.name}, ${status}${pinned ? ', pinned' : ''}`}
      accessibilityActions={[{ name: 'longpress', label: 'Thread actions' }]} onAccessibilityAction={() => onHold(task, 200)}>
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
        {/* The answer's first words, so a finished thread says what came of it (Owner, 18 Dec 2026). */}
        {!live && preview ? <Text style={s.rowPreview} numberOfLines={1}>{preview}</Text> : null}
      </View>
      {skippable && !archived && (
        <Pressable onPress={() => dontAnswer(task)} hitSlop={10} style={s.skip} accessibilityRole="button" accessibilityLabel="Don't answer">
          <Icon name="xmark" size={11} color={colors.text3} />
        </Pressable>
      )}
    </PressScale>
    </SwipeRow>
  )
})

/** A thread's place in the list: the glide when it moves, the card's corners, and the row itself. */
const ListRow = memo(function ListRow({ first, last, ...row }: ComponentProps<typeof TaskRow> & { first: boolean; last: boolean }) {
  const s = useStyles()
  return (
    <Animated.View layout={softMove} entering={softIn} exiting={softOut} style={[s.card, s.glassCard, first && s.cardFirst, last && s.cardLast]}>
      {!first && <View style={s.separator} />}
      <TaskRow {...row} />
    </Animated.View>
  )
})

const notChanged = (e: Error) => Alert.alert('Not changed', e.message)

/** Reads the pins now, not when the row was drawn (the swipe keeps its first callback). */
function togglePin(task: BotTask) {
  haptic('success')
  const { keys, set } = useThreadPins.getState()
  set(task.chatKey, !keys.has(task.chatKey))
}

function archiveThread(task: BotTask, on: boolean) {
  const id = threadIdOf(task.chatKey)
  if (!id) return
  void useThreads.getState().update(task.profile, id, { archived: on }).then(() => {
    haptic('success')
    if (on) useThreadPins.getState().set(task.chatKey, false)
  }).catch(notChanged)
}

/** Ending a thread stops the bot first if it is still on it. */
function endOrReopen(task: BotTask, ended: boolean) {
  const busy = task.state === 'working'
  void (ended ? reopenThread(task.chatKey) : endThread(task.chatKey, busy ? () => useGroove.getState().stop(task.chatKey) : undefined))
    .then(() => haptic('success')).catch(notChanged)
}

/** What holding a thread offers, on the same soft menu as holding a bot (KHA-161). */
function ThreadMenu({ task, bot, at, archived, ended, pinned, onClose }: {
  task: BotTask; bot: Bot; at: number; archived: boolean; ended: boolean; pinned: boolean; onClose: () => void
}) {
  const thread = task.chatKey !== task.profile
  const entries: HoldEntry[] = [
    ...(archived ? [] : [{ label: pinned ? 'Unpin' : 'Pin', icon: pinned ? 'pin.slash' : 'pin', onPress: () => togglePin(task) } as HoldEntry]),
    ...(canDismiss({ state: task.state, done: ended }) && !archived ? [{ label: "Don't answer", icon: 'xmark', onPress: () => dontAnswer(task) } as HoldEntry] : []),
    ...(thread ? [
      { label: ended ? 'Reopen thread' : 'End thread', icon: ended ? 'arrow.uturn.backward' : 'checkmark', onPress: () => endOrReopen(task, ended) },
      { label: archived ? 'Unarchive' : 'Archive', icon: archived ? 'tray.and.arrow.up' : 'archivebox', onPress: () => archiveThread(task, !archived) },
      { label: 'Delete', icon: 'trash', danger: true, onPress: () => confirmDeleteThread(task.chatKey) },
    ] as HoldEntry[] : canHide(task) ? [{ label: 'Hide from this list', icon: 'eye.slash', onPress: () => hideRow(task) } as HoldEntry] : []),
  ]
  return <HoldMenu bot={bot} at={at} onClose={onClose} title={taskTitle(task, 90)} entries={entries}
    text={task.answer ? plain(task.answer).replace(/\s+/g, ' ').trim().slice(0, 300) : taskStatusText(task)} />
}

/** Done work by day, newest first: Today, Yesterday, This week, then Earlier (folded). */
const DAY_ORDER = ['Today', 'Yesterday', 'This week', 'Earlier'] as const
type Day = (typeof DAY_ORDER)[number]
function dayOf(ts: number | undefined, now = new Date()): Day {
  if (!ts) return 'Earlier'
  const date = new Date(ts * 1000)
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (date.getTime() >= start) return 'Today'
  if (date.getTime() >= start - 86400000) return 'Yesterday'
  if (date.getTime() >= start - 6 * 86400000) return 'This week'
  return 'Earlier'
}

/** The line under the big title: what is going on right now, in a few words. */
function summaryOf(groups: { section: Section; tasks: BotTask[] }[]): string {
  const n = (section: Section) => groups.find((g) => g.section === section)?.tasks.length ?? 0
  const parts = [n('needs') && `${n('needs')} need${n('needs') === 1 ? 's' : ''} you`, n('working') && `${n('working')} working`,
    n('waiting') && `${n('waiting')} waiting`].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'All caught up'
}

/** How many rows to draw: about two screenfuls, then more as you scroll towards the end of them. Building a long list in
 *  one go held the phone for most of a second at launch (153 threads, KHA-159). */
const FIRST_ROWS = 20
const MORE_ROWS = 12
/** How close to the end of the drawn rows (in points) the next ones are added. */
const AHEAD = 1200
function useRowsAsNeeded(total: number) {
  const [count, setCount] = useState(FIRST_ROWS)
  const onScroll = useCallback(({ nativeEvent: e }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const left = e.contentSize.height - e.contentOffset.y - e.layoutMeasurement.height
    if (left < AHEAD) setCount((n) => (n < total ? n + MORE_ROWS : n))
  }, [total])
  return { count, onScroll }
}

/** Every thread, grouped as on the Mac: needs you, working, waiting, then finished work by day. Drawn in the glass
 *  panel that slides in from the left (Owner, 19 Dec 2026: "older threads should show with a swipe from the left"). */
export const ThreadList = memo(function ThreadList({ onOpen, onClose }: { onOpen: (key: string) => void; onClose: () => void }) {
  const s = useStyles()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const bots = useGroove((st) => st.bots)
  const conn = useGroove((st) => st.conn)
  const loaded = useThreads((st) => st.loaded)
  const all = useThreadTasks()
  // One bot's threads only, as the Mac's "All bots" picker (Owner, 19 Dec 2026).
  const [only, setOnly] = useState<string>()
  const [picking, setPicking] = useState(false)
  const tasks = useMemo(() => (only ? all.filter((t) => t.profile === only) : all), [all, only])
  useDayTick()
  const archived = useArchived()
  const ended = useEnded()
  const groups = useMemo(() => groupWithDone(tasks, archived, ended), [tasks, archived, ended])
  // Owner, 18 Dec 2026: everything sat folded under one "Done 25" row and the page looked empty. Now what is going
  // on sits on top, finished work follows by day (open), and only Earlier and Archived fold.
  const pins = useThreadPins((st) => st.keys)
  const [held, setHeld] = useState<{ key: string; at: number } | null>(null)
  const blocks = useMemo<Block[]>(() => {
    const out: Block[] = []
    for (const g of groups) {
      if (g.section === 'done') {
        for (const day of DAY_ORDER) {
          const list = g.tasks.filter((t) => dayOf(t.ts) === day)
          if (list.length) out.push({ id: `day-${day}`, label: day, tasks: list, fold: true })
        }
      } else {
        out.push({ id: g.section, label: g.section === 'archived' ? 'Archived' : SECTION_LABEL[g.section as TaskSection], tasks: g.tasks,
          fold: g.section === 'archived', accent: g.section === 'needs' ? 'warn' : g.section === 'working' ? 'live' : undefined })
      }
    }
    return withPins(out, pins)
  }, [groups, pins])
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set(['day-Today', 'day-Yesterday', 'day-This week']))
  const toggle = (id: string) => {
    haptic('selection')
    setUnfolded((v) => { const next = new Set(v); if (next.has(id)) next.delete(id); else next.add(id); return next })
  }
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const byProfile = useMemo(() => new Map(bots.map((b) => [b.profile, b])), [bots])
  const shown = useMemo(() => (q ? blocks.map((g) => ({ ...g, fold: false, tasks: g.tasks.filter((t) =>
    `${taskTitle(t, 200)} ${t.request} ${byProfile.get(t.profile)?.name ?? ''}`.toLowerCase().includes(q)) })).filter((g) => g.tasks.length) : blocks), [blocks, q, byProfile])
  const rows = useMemo(() => flatRows(shown, unfolded), [shown, unfolded])
  const { count, onScroll } = useRowsAsNeeded(rows.length)
  const waitingForList = conn === 'connecting' || (!loaded && conn === 'open')
  const open = useCallback((key: string) => { onClose(); onOpen(key) }, [onClose, onOpen])
  const hold = useCallback((task: BotTask, at: number) => setHeld({ key: task.chatKey, at }), [])
  const heldTask = held ? tasks.find((t) => t.chatKey === held.key) : undefined
  const heldBot = heldTask ? byProfile.get(heldTask.profile) : undefined
  return (
    <View style={{ flex: 1 }}>
      <View style={[s.panelHead, { paddingTop: 14 }]}>
        <Text style={s.panelTitle} accessibilityRole="header">Threads</Text>
        <BotFilter bots={bots} only={only} open={picking} onToggle={() => { haptic('selection'); setPicking((v) => !v) }} />
      </View>
      {picking && <BotPicker bots={bots} only={only} onPick={(p) => { haptic('selection'); setOnly(p); setPicking(false) }} />}
      {blocks.length > 0 && <Text style={[s.summary, s.panelSummary]}>{summaryOf(groups)}</Text>}
      <View style={s.panelSearch}>
        <Icon name="magnifyingglass" size={14} color={colors.text3} />
        <TextInput style={s.panelSearchInput} value={query} onChangeText={setQuery} placeholder="Search threads" placeholderTextColor={colors.text3}
          keyboardAppearance={colors.scheme} clearButtonMode="while-editing" autoCorrect={false} returnKeyType="search" accessibilityLabel="Search threads" />
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }} showsVerticalScrollIndicator={false}
        onScroll={onScroll} scrollEventThrottle={64}
        keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled">
        {/* One flat list, each row with its own key: a thread that moves to another group glides there, and the rows
            around one that goes close up softly (KHA-161). */}
        {shown.length > 0 && (
          <LayoutAnimationConfig skipEntering>
          <Animated.View entering={softIn}>
            {rows.slice(0, count).map((r) => {
              const g = r.block
              if (r.kind === 'head') return (
                <Animated.View key={r.key} layout={softMove} entering={softIn} exiting={softOut} style={s.block}>
                  <Pressable onPress={g.fold ? () => toggle(g.id) : undefined} style={s.sectionHead}
                    accessibilityRole={g.fold ? 'button' : 'header'} accessibilityState={g.fold ? { expanded: r.open } : undefined}>
                    {g.accent && <View style={[s.dot, { backgroundColor: g.accent === 'warn' ? colors.warn : colors.success }]} />}
                    <Text style={s.sectionName}>{g.label}</Text>
                    <Text style={s.sectionCount}>{g.tasks.length}</Text>
                    {g.fold && <Icon name={r.open ? 'chevron.down' : 'chevron.right'} size={12} color={colors.text4} />}
                  </Pressable>
                </Animated.View>
              )
              const bot = byProfile.get(r.task.profile)
              return bot ? (
                <ListRow key={r.key} first={r.first} last={r.last} task={r.task} bot={bot} archived={archived.has(r.task.key)} ended={ended.has(r.task.key)} pinned={pins.has(r.task.chatKey)} onOpen={open} onHold={hold} />
              ) : null
            })}
          </Animated.View>
          </LayoutAnimationConfig>
        )}
        {!shown.length && (
          waitingForList ? <SkeletonRows style={{ marginTop: 16 }} /> : q ? <Text style={s.empty}>No thread matches “{query.trim()}”.</Text> : (
            <View style={s.emptyBox}>
              <GhostLogo size={56} />
              <Text style={s.emptyTitle}>No threads yet</Text>
              <Text style={s.emptyText}>Give the router a task and its thread shows up here, with what the bot is doing while it works.</Text>
            </View>
          )
        )}
      </ScrollView>
      {held && heldTask && heldBot && <ThreadMenu task={heldTask} bot={heldBot} at={held.at} archived={archived.has(heldTask.key)} ended={ended.has(heldTask.key)}
        pinned={pins.has(heldTask.chatKey)} onClose={() => setHeld(null)} />}
    </View>
  )
})

/** "All bots ⌄": which bot's threads the panel shows. */
function BotFilter({ bots, only, open, onToggle }: { bots: Bot[]; only?: string; open: boolean; onToggle: () => void }) {
  const s = useStyles()
  const colors = useColors()
  const bot = only ? bots.find((b) => b.profile === only) : undefined
  return (
    <PressScale onPress={onToggle} accessibilityRole="button" accessibilityLabel={`Show threads of ${bot?.name ?? 'all bots'}`} accessibilityState={{ expanded: open }}>
      <Glass interactive style={s.filter}>
        {bot && <Avatar bot={bot} size={20} />}
        <Text style={s.filterText} numberOfLines={1}>{bot ? bot.name.split(/\s+/)[0] : 'All bots'}</Text>
        <Icon name={open ? 'chevron.up' : 'chevron.down'} size={11} color={colors.text3} />
      </Glass>
    </PressScale>
  )
}

/** The bot list under the filter, with a search field as on the Mac. */
function BotPicker({ bots, only, onPick }: { bots: Bot[]; only?: string; onPick: (profile: string | undefined) => void }) {
  const s = useStyles()
  const colors = useColors()
  const [q, setQ] = useState('')
  const shown = bots.filter((b) => !b.hidden && b.name.toLowerCase().includes(q.trim().toLowerCase()))
  const row = (key: string, label: string, picked: boolean, bot?: Bot) => (
    <Pressable key={key} onPress={() => onPick(bot?.profile)} style={({ pressed }) => [s.pickRow, pressed && { backgroundColor: colors.subtle }]}
      accessibilityRole="button" accessibilityState={{ selected: picked }}>
      {bot ? <Avatar bot={bot} size={26} /> : <View style={s.pickAll}><Icon name="person.3.fill" size={12} color={colors.text2} /></View>}
      <Text style={s.pickName} numberOfLines={1}>{label}</Text>
      {picked && <Icon name="checkmark" size={14} color={colors.actionBlue} />}
    </Pressable>
  )
  return (
    <Animated.View entering={softIn} exiting={softOut}>
      <Glass style={s.picker}>
        <View style={s.pickSearch}>
          <Icon name="magnifyingglass" size={13} color={colors.text3} />
          <TextInput style={s.pickInput} value={q} onChangeText={setQ} placeholder="Find a bot" placeholderTextColor={colors.text3}
            keyboardAppearance={colors.scheme} autoCorrect={false} clearButtonMode="while-editing" accessibilityLabel="Find a bot" />
        </View>
        <ScrollView style={{ maxHeight: 300 }} keyboardShouldPersistTaps="handled">
          {!q.trim() && row('all', 'All bots', !only)}
          {shown.map((b) => row(b.profile, b.name, only === b.profile, b))}
        </ScrollView>
      </Glass>
    </Animated.View>
  )
}

/**
 * The first page (KHA-124, like the Mac's Threads with nothing open): Beacon in the middle, the threads at work as
 * cards, and the one box that goes to the router. The full list is in the glass panel on the left: swipe from the
 * left edge, or the sidebar button.
 */
export const ThreadsPage = memo(function ThreadsPage({ lift, onOpen, onSearch }: { lift: number; onOpen: (key: string) => void; onSearch: () => void }) {
  const s = useStyles()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const bots = useGroove((st) => st.bots)
  const conn = useGroove((st) => st.conn)
  const tasks = useThreadTasks()
  useDayTick()
  useEffect(() => {
    // A working state isn't kept: after a restart the turn is over, and the chat's own load says what it became.
    const { chats } = useGroove.getState()
    keepThreadStates(Object.fromEntries(tasks.filter((t) => t.chatKey !== t.profile && chats[t.chatKey]?.loaded && t.state !== 'working')
      .map((t) => [t.chatKey, t.state])))
  }, [tasks])
  // The working bot in the Dynamic Island and on the lock screen (KHA-103).
  useLiveActivity(tasks, bots, useGroove((st) => st.startupReady))
  const archived = useArchived()
  const ended = useEnded()
  const { pull, scroll } = usePullToSearch(onSearch)
  const visible = useMemo(() => bots.filter((b) => !b.hidden), [bots])
  const byProfile = useMemo(() => new Map(bots.map((b) => [b.profile, b])), [bots])
  const routerName = useRouter((st) => st.settings.name)
  const loadRouter = useRouter((st) => st.load)
  useEffect(() => { if (conn === 'open') void loadRouter() }, [conn, loadRouter])
  const [text, setText] = useState('')
  const [note, setNote] = useState<RouterNote>()
  const [asked, setAsked] = useState<string>()
  const [focused, setFocused] = useState(false)
  const userName = useGroove((st) => st.userName)
  const send = useRef<((text: string) => void) | null>(null)
  const input = useRef<TextInputInstance>(null)
  // A conversation with the router on this screen: what you asked, then him working on it or his answer. The hero
  // shrinks away for it, and the examples go as soon as you tap one or start typing (Owner, 19 Dec 2026).
  const talking = !!asked || !!note
  const question = asked ?? note?.question
  // The threads at work, or waiting on you, as cards under the router (newest first, at most four).
  const atWork = useMemo(() => tasks.filter((t) => !archived.has(t.key) && !ended.has(t.key) &&
    (t.state === 'working' || t.state === 'approval' || t.state === 'question')).sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0)).slice(0, 4), [tasks, archived, ended])
  // What the front door says and offers (lib/routerHome.ts): what waits on you, answers to read, a routine due,
  // then asks for the time of day. Chats already shown as work cards below aren't repeated.
  const unread = useGroove((st) => st.unread)
  const routines = useRoutinesSoon(visible, conn === 'open' || conn === 'demo')
  const now = useMinute()
  const [visit] = useState(() => Math.random())
  const home = useMemo(() => routerHome({
    bots: visible, tasks, hidden: new Set([...archived, ...ended]), shown: new Set(atWork.map((t) => t.chatKey)),
    unread, routines, now, pick: visit,
  }), [visible, tasks, archived, ended, atWork, unread, routines, now, visit])
  const suggest = (item: RouterSuggestion) => {
    const a = item.action
    if (a.kind === 'open') onOpen(a.chatKey)
    else if (a.kind === 'routine') router.push({ pathname: '/routines', params: { profile: a.profile } })
    else send.current?.(a.text)
  }
  const pick = (bot: string) => {
    if (note?.kind !== 'ask') return
    const offered = note
    setNote(undefined)
    void pickOffered(offered, bot, routerName).then(onOpen).catch((e: Error) => Alert.alert('Not started', e.message))
  }
  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + 48, paddingBottom: lift + 110 }} showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" {...scroll}>
        <Animated.View entering={softIn}>
          {!talking && <RouterHero bots={visible} home={home} examples={!focused && !text.trim()} onSuggest={suggest} />}
          {talking && (
            <Animated.View entering={softIn} style={s.talkHead}>
              <Beacon size={40} glow label={routerName} />
              <Text style={s.talkName}>{routerName.toUpperCase()}</Text>
              {!asked && <Pressable onPress={() => { haptic('selection'); setNote(undefined) }} hitSlop={10} style={s.talkDone}
                accessibilityRole="button" accessibilityLabel="New task"><Text style={s.talkDoneText}>New task</Text></Pressable>}
            </Animated.View>
          )}
          {question && <RouterAsked text={question} />}
          {asked && <RouterThinking />}
          {note && <RouterReply note={note} bots={visible} onPick={pick} onClose={() => setNote(undefined)} />}
          {atWork.length > 0 && <View style={{ marginTop: 18 }}>
            {atWork.map((t) => { const bot = byProfile.get(t.profile); return bot ? <WorkCard key={t.key} task={t} bot={bot} onOpen={onOpen} /> : null })}
          </View>}
        </Animated.View>
      </ScrollView>
      <LinearGradient colors={[colors.bg, colors.bg + '00']} style={[s.fadeTop, { height: insets.top + 64 }]} pointerEvents="none" />
      <PullHint pull={pull} top={insets.top + 58} />
      <View style={[s.topBar, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
        <GlassButton text={initials(userName || 'Me')} label="Settings" onPress={() => router.push('/settings')} />
        <View style={s.topRight}>
          <GlassButton icon="magnifyingglass" label="Search chats and bots" onPress={() => { haptic('selection'); onSearch() }} />
          <UsageMeter />
        </View>
      </View>
      <RouterBox lift={lift} bots={visible} text={text} setText={setText} inputRef={input} onNote={setNote}
        onAsked={setAsked} onFocusChange={setFocused} sendRef={send}
        onStarted={(key) => { setNote(undefined); onOpen(key) }} />
    </View>
  )
})

const useStyles = themedStyles((colors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: size.edge, paddingBottom: 8 },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  hero: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 6, gap: 2 },
  talkHead: { alignItems: 'center', gap: 6, paddingTop: 6 },
  talkName: { color: '#ff8a3d', fontSize: 13, fontWeight: '600', letterSpacing: 1.2 },
  talkDone: { marginTop: 4, paddingHorizontal: 12, height: 28, borderRadius: 14, justifyContent: 'center', backgroundColor: colors.subtle },
  talkDoneText: { color: colors.text2, fontSize: 13, fontWeight: '500' },
  filter: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, maxWidth: 170, paddingHorizontal: 12, borderRadius: 18 },
  filterText: { color: colors.text, fontSize: 15, fontWeight: '500', flexShrink: 1 },
  picker: { marginHorizontal: 14, marginTop: 10, borderRadius: 22, paddingVertical: 6, overflow: 'hidden' },
  pickSearch: { flexDirection: 'row', alignItems: 'center', gap: 7, marginHorizontal: 8, marginBottom: 4, height: 34, borderRadius: 17, paddingHorizontal: 10, backgroundColor: 'rgba(120,120,128,0.24)' },
  pickInput: { flex: 1, color: colors.text, fontSize: 15, height: 34 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 44, paddingHorizontal: 12, marginHorizontal: 4, borderRadius: 12 },
  pickAll: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.subtle },
  pickName: { flex: 1, color: colors.text, fontSize: 16 },
  panelHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18 },
  panelTitle: { color: colors.text, fontSize: 30, fontWeight: '700' },
  panelSummary: { paddingHorizontal: 18, marginTop: 2 },
  panelSearch: { flexDirection: 'row', alignItems: 'center', gap: 7, marginHorizontal: 14, marginTop: 12, marginBottom: 2, height: 38, borderRadius: 19, paddingHorizontal: 12, backgroundColor: 'rgba(120,120,128,0.24)' },
  panelSearchInput: { flex: 1, color: colors.text, fontSize: 16, height: 38 },
  // Solid, so a row that glides past another never shows through it.
  glassCard: { backgroundColor: colors.scheme === 'dark' ? '#131313' : '#f2f2f2' },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  viewPill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, paddingHorizontal: 16, borderRadius: 19,
    backgroundColor: colors.group, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassLine },
  viewPillText: { color: colors.text, fontSize: 15, fontWeight: '500' },
  bigTitle: { color: colors.text, fontSize: 32, fontWeight: '700', letterSpacing: 0.2 },
  summary: { color: colors.text3, fontSize: 15 },
  block: { marginTop: 14 },
  card: { marginHorizontal: 14, backgroundColor: colors.group, overflow: 'hidden' },
  cardFirst: { borderTopLeftRadius: 18, borderTopRightRadius: 18 },
  cardLast: { borderBottomLeftRadius: 18, borderBottomRightRadius: 18 },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.groupLine, marginLeft: 66 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  sectionCount: { color: colors.text4, fontSize: 13, fontVariant: ['tabular-nums'] },
  emptyBox: { alignItems: 'center', gap: 10, marginTop: 90, paddingHorizontal: 40 },
  emptyTitle: { color: colors.text, fontSize: 18, fontWeight: '600', marginTop: 6 },
  emptyText: { color: colors.text3, fontSize: 15, textAlign: 'center', lineHeight: 21 },
  fadeTop: { position: 'absolute', top: 0, left: 0, right: 0 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 22, paddingBottom: 7 },
  sectionName: { color: colors.text2, fontSize: 14, fontWeight: '600', flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 11, minHeight: 64 },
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
  rowPreview: { color: colors.text4, fontSize: 14, lineHeight: 19 },
  empty: { color: colors.text3, textAlign: 'center', marginTop: 80, fontSize: 15, paddingHorizontal: 32 },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0 },
}))
