/**
 * A bot's own side of the workflow, or one whole task, opened from the Canvas.
 *
 * - With `bot`: the bot's running tasks first, then the ones it finished. For each, its role (lead, or who asked
 *   it), how long, how many steps, what it is doing now, and everything it received, did, sent and got back,
 *   with the data behind each step (what went in, what came out). Tap a row for the full text.
 * - With `task` only: the task's name in its colour, its progress, and each bot's part in tree order.
 * Updates live while it is open (same data as the Canvas: lib/flows.ts).
 */
import { useMemo, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import type { Bot } from '@shared/types'
import { findBot } from '@shared/lib/agents'
import { duration, isActive, STATE_LABEL, tasksOfBot, type FlowEvent, type FlowNode, type FlowTask } from '@shared/lib/workflow'
import { TaggedText } from '../components/Markdown'
import { useGroove } from '../lib/store'
import { useFlows } from '../lib/flows'
import { haptic } from '../lib/haptics'
import { shortWhen } from '../lib/when'
import { Sheet, SheetAction } from '../components/SheetHeader'
import { GlassButton } from '../components/GlassButton'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icon'
import { useColors, themedStyles } from '../theme'

const ICON: Record<FlowEvent['kind'], Parameters<typeof Icon>[0]['name']> = {
  asked: 'person.crop.circle', received: 'arrow.down', sent: 'arrow.up', answer: 'arrowshape.turn.up.left', step: 'wrench.and.screwdriver',
  note: 'bubble.left', reply: 'checkmark', approval: 'hand.raised', error: 'exclamationmark.triangle',
}

/** Events shown per bot before "Show N earlier". */
const EVENTS_FIRST = 8

/** Another bot's side or a whole task, on its own page, so swiping right comes back here. */
function openPart(params: { bot?: string; task?: string }) {
  haptic('selection')
  router.push({ pathname: '/canvas-detail', params })
}

/** A full page (swipe right from anywhere to go back), with the sheet's look and a back button. */
function Page({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  const insets = useSafeAreaInsets()
  const colors = useColors()
  return (
    <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.sheet }}>
      <Sheet title={title} right={right} left={<GlassButton icon="chevron.left" label="Back" onPress={() => router.back()} />}>{children}</Sheet>
    </View>
  )
}

function title(event: FlowEvent, name: (p: string) => string): string {
  switch (event.kind) {
    case 'asked': return 'You asked'
    case 'received': return `Received from ${event.bot ? name(event.bot) : 'a teammate'}`
    case 'sent': return `Sent to ${event.bot ? name(event.bot) : 'a teammate'}`
    case 'answer': return `Answer from ${event.bot ? name(event.bot) : 'a teammate'}`
    case 'reply': return 'Replied'
    case 'note': return 'Update'
    case 'approval': return 'Asked for your OK'
    case 'error': return 'Problem'
    default: return event.text
  }
}

function EventRow({ event, color, name }: { event: FlowEvent; color: string; name: (p: string) => string }) {
  const s = useStyles()
  const colors = useColors()
  const [open, setOpen] = useState(false)
  const step = event.kind === 'step'
  const head = step ? event.text : title(event, name)
  const body = step ? undefined : event.text
  const more = !!(body && body.length > 140) || !!event.input || !!event.output
  const tint = event.state === 'error' ? colors.danger : event.state === 'running' ? color : colors.text3
  return (
    <Pressable onPress={() => { if (more) { haptic('selection'); setOpen((v) => !v) } }} style={s.event} accessibilityRole={more ? 'button' : undefined}>
      <View style={[s.eventIcon, { borderColor: event.kind === 'sent' || event.kind === 'received' || event.kind === 'answer' ? color : colors.groupLine }]}>
        <Icon name={ICON[event.kind]} size={13} color={tint} />
      </View>
      <View style={s.eventBody}>
        <View style={s.eventHead}>
          <TaggedText style={[s.eventTitle, event.state === 'running' && { color: colors.text }]} numberOfLines={open ? undefined : 2} size={15} text={head} />
          {event.state === 'running' ? <View style={[s.live, { backgroundColor: color }]} /> : event.ts ? <Text style={s.time}>{shortWhen(event.ts)}</Text> : null}
        </View>
        {!!body && (
          <View style={[s.data, (event.kind === 'sent' || event.kind === 'received' || event.kind === 'answer') && { borderColor: color + 'aa', backgroundColor: color + '12' }]}>
            <TaggedText style={s.dataText} numberOfLines={open ? undefined : 4} selectable={open} size={15} text={body} />
          </View>
        )}
        {open && event.input && <Text style={s.io} selectable><Text style={s.ioLabel}>In  </Text>{event.input}</Text>}
        {open && event.output && <Text style={s.io} selectable><Text style={s.ioLabel}>Out  </Text>{event.output}</Text>}
        {more && <Text style={s.more}>{open ? (step ? 'Hide data' : 'Show less') : (step ? 'Show data' : 'Show all')}</Text>}
      </View>
    </Pressable>
  )
}

function NodeCard({ task, node, bot, name, showBot }: { task: FlowTask; node: FlowNode; bot: (p: string) => Bot; name: (p: string) => string; showBot: boolean }) {
  const s = useStyles()
  const colors = useColors()
  const [all, setAll] = useState(false)
  const parent = node.parent ? task.nodes.find((n) => n.key === node.parent) : undefined
  const role = !parent ? (task.origin === 'you' ? 'Lead · keeps you posted' : `Lead · asked by ${name(task.origin)}`) : `Asked by ${name(parent.profile)}`
  const events = all ? node.events : node.events.slice(-EVENTS_FIRST)
  return (
    <View style={[s.card, { marginLeft: showBot ? Math.min(node.depth, 3) * 14 : 0 }]}>
      <Pressable style={s.cardHead} disabled={!showBot} onPress={() => openPart({ bot: node.profile, task: task.id })}
        accessibilityRole={showBot ? 'button' : undefined} accessibilityHint={showBot ? 'Shows this bot\'s side of the work' : undefined}>
        {showBot && <Avatar bot={bot(node.profile)} size={28} />}
        <View style={{ flex: 1 }}>
          {showBot && <Text style={s.cardName}>{name(node.profile)}</Text>}
          <Text style={s.cardMeta} numberOfLines={2}>
            {[role, STATE_LABEL[node.state], node.steps ? `${node.steps} step${node.steps === 1 ? '' : 's'}` : '', duration(node.startedAt, node.endedAt)].filter(Boolean).join(' · ')}
          </Text>
        </View>
        {showBot && <Icon name="chevron.right" size={13} color={colors.text4} />}
      </Pressable>
      {isActive(node.state) && !!node.now && <Text style={[s.now, { color: task.color }]}>{node.now}</Text>}
      {node.events.length > events.length && (
        <Pressable onPress={() => { haptic('selection'); setAll(true) }}><Text style={s.more}>Show {node.events.length - events.length} earlier</Text></Pressable>
      )}
      {events.map((e) => <EventRow key={e.id} event={e} color={task.color} name={name} />)}
      {all && node.events.length > EVENTS_FIRST && (
        <Pressable onPress={() => { haptic('selection'); setAll(false) }}><Text style={s.more}>Show less</Text></Pressable>
      )}
      {!node.events.length && <Text style={s.cardMeta}>Got the message; nothing to show yet.</Text>}
    </View>
  )
}

function TaskHeader({ task, onPress }: { task: FlowTask; onPress?: () => void }) {
  const s = useStyles()
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={s.taskHead}>
      <View style={s.taskRow}>
        <View style={[s.taskDot, { backgroundColor: task.color }]} />
        <Text style={s.taskTitle} numberOfLines={2}>{task.title}</Text>
      </View>
      <Text style={s.cardMeta}>
        {[STATE_LABEL[task.state], task.progress?.label, `${task.steps} step${task.steps === 1 ? '' : 's'}`, duration(task.startedAt, task.endedAt), `started ${shortWhen(task.startedAt)}`].filter(Boolean).join(' · ')}
      </Text>
      {task.progress && (
        <View style={s.bar}><View style={[s.barFill, { backgroundColor: task.color, width: `${Math.max(4, (task.progress.done / Math.max(1, task.progress.total)) * 100)}%` }]} /></View>
      )}
    </Pressable>
  )
}

export default function CanvasDetail() {
  const s = useStyles()
  const { bot: profile, task: taskId } = useLocalSearchParams<{ bot?: string; task?: string }>()
  const bots = useGroove((st) => st.bots)
  const tasks = useFlows((st) => st.tasks)
  const bot = (p: string): Bot => findBot(bots, p) ?? ({ profile: p, name: p, color: '#8e8e93', shape: 'pebble', avatar: null } as unknown as Bot)
  const name = (p: string) => (p === 'you' ? 'you' : bot(p).name)
  const mine = useMemo(() => (profile ? tasksOfBot(tasks, profile) : []), [tasks, profile])
  const task = taskId ? tasks.find((t) => t.id === taskId) : undefined

  if (profile) {
    const me = bot(profile)
    const running = mine.filter((t) => isActive(t.state))
    const ordered = taskId ? [...mine.filter((t) => t.id === taskId), ...mine.filter((t) => t.id !== taskId)] : mine
    return (
      <Page title={me.name} right={<SheetAction label="Chat" onPress={() => {
        haptic('selection')
        useGroove.getState().openChat(profile)
        router.push({ pathname: '/chat/[profile]', params: { profile } })
      }} />}>
        <View style={s.hero}>
          <Avatar bot={me} size={64} />
          <Text style={s.heroText}>
            {running.length ? `Working on ${running.length} task${running.length === 1 ? '' : 's'}` : mine.length ? 'Idle · nothing running' : 'Idle · no tasks in the last two days'}
          </Text>
        </View>
        {ordered.map((t) => (
          <View key={t.id} style={s.section}>
            <TaskHeader task={t} onPress={() => openPart({ task: t.id })} />
            {t.nodes.filter((n) => n.profile === profile).map((n) => <NodeCard key={n.key} task={t} node={n} bot={bot} name={name} showBot={false} />)}
          </View>
        ))}
      </Page>
    )
  }
  if (!task) {
    return (
      <Page title="Task">
        <Text style={s.cardMeta}>This task is no longer on the Canvas.</Text>
      </Page>
    )
  }
  return (
    <Page title="Task">
      <TaskHeader task={task} />
      {task.asked && (
        <View style={[s.data, { borderColor: task.color + 'aa', backgroundColor: task.color + '12' }]}>
          <Text style={s.ioLabel}>{task.origin === 'you' ? 'You asked' : `${name(task.origin)} asked`}</Text>
          <Text style={s.dataText} numberOfLines={6}>{task.asked}</Text>
        </View>
      )}
      {task.nodes.map((n) => <NodeCard key={n.key} task={task} node={n} bot={bot} name={name} showBot />)}
    </Page>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  hero: { alignItems: 'center', gap: 8, paddingVertical: 6 },
  heroText: { color: colors.text2, fontSize: 14 },
  section: { gap: 8, marginTop: 8 },
  taskHead: { gap: 6, paddingVertical: 4 },
  taskRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  taskDot: { width: 12, height: 12, borderRadius: 6 },
  taskTitle: { color: colors.text, fontSize: 18, fontWeight: '600', flex: 1 },
  bar: { height: 4, borderRadius: 2, backgroundColor: colors.subtle, overflow: 'hidden', marginTop: 2 },
  barFill: { height: 4, borderRadius: 2 },
  card: { backgroundColor: colors.group, borderRadius: 16, padding: 12, gap: 10 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardName: { color: colors.text, fontSize: 15, fontWeight: '600' },
  cardMeta: { color: colors.text3, fontSize: 12 },
  now: { fontSize: 13, fontWeight: '600' },
  event: { flexDirection: 'row', gap: 10 },
  eventIcon: { width: 26, height: 26, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  eventBody: { flex: 1, gap: 5 },
  eventHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  eventTitle: { color: colors.text2, fontSize: 14, flex: 1 },
  time: { color: colors.text4, fontSize: 11, marginTop: 2 },
  live: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  data: { borderRadius: 10, borderWidth: 1, borderColor: colors.groupLine, paddingHorizontal: 10, paddingVertical: 8, gap: 4 },
  dataText: { color: colors.text, fontSize: 14, lineHeight: 19 },
  io: { color: colors.code, fontSize: 12, fontFamily: 'Menlo', lineHeight: 16 },
  ioLabel: { color: colors.text3, fontSize: 11, fontWeight: '700' },
  more: { color: colors.link, fontSize: 13 },
}))
