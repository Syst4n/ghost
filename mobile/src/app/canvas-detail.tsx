/**
 * A whole task, or one bot's side of the work, opened from the Canvas (redesigned 8 Dec 2026: Owner found the old
 * page, a wall of chat bubbles, "horrible … not clean … not readable").
 *
 * - With `task`: the task's name, state and progress; what was asked, in a short quote; the result (and a chart
 *   when a bot drew one); then how it went: each bot as one card on a line in the task's colour (teammates branch
 *   off the bot that asked them), with what it did as icons and counts, and what came out in a few words.
 * - With `bot`: the bot's own card for each task it is in, running first, and its full activity behind
 *   "Activity" for when the details matter (what it received, each step with its data, what it sent back).
 * Full pages that swipe right to go back. Updates live (same data as the Canvas: lib/flows.ts).
 */
import { useMemo, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { LinearGradient } from 'expo-linear-gradient'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { SFSymbol } from 'expo-symbols'
import type { Bot } from '@shared/types'
import { findBot } from '@shared/lib/agents'
import { actionIcon, actionKind, gist, nodeStory, taskStory, withoutCanvas } from '@shared/lib/canvasStory'
import { duration, isActive, STATE_LABEL, tasksOfBot, type FlowEvent, type FlowNode, type FlowState, type FlowTask } from '@shared/lib/workflow'
import { TaggedText } from '../components/Markdown'
import { useGroove } from '../lib/store'
import { useFlows } from '../lib/flows'
import { haptic } from '../lib/haptics'
import { shortWhen } from '../lib/when'
import { SheetHeader, SheetAction, SHEET_HEAD } from '../components/SheetHeader'
import { GlassButton } from '../components/GlassButton'
import { Avatar } from '../components/Avatar'
import { CanvasChart, CHART_H } from '../components/CanvasChart'
import { canvasBg } from '../components/CanvasPage'
import { Icon } from '../components/Icon'
import { useColors, themedStyles } from '../theme'

/** Activity rows shown before "Show N earlier". */
const EVENTS_FIRST = 12

function openPart(params: { bot?: string; task?: string }) {
  haptic('selection')
  router.push({ pathname: '/canvas-detail', params })
}

/** A full black page (swipe right from anywhere to go back) with a floating header: back, title, an action. */
function Page({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  const insets = useSafeAreaInsets()
  const colors = useColors()
  const bg = canvasBg(colors)
  const head = insets.top + SHEET_HEAD
  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      <ScrollView contentContainerStyle={{ paddingTop: head + 20, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 32, gap: 18 }}
        showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
      <View style={{ position: 'absolute', left: 0, right: 0, top: 0, paddingTop: insets.top }} pointerEvents="box-none">
        <LinearGradient colors={[bg, bg, bg + '00']} locations={[0, 0.7, 1]} style={[StyleSheet.absoluteFill, { bottom: -16 }]} pointerEvents="none" />
        <SheetHeader title={title} right={right} left={<GlassButton icon="chevron.left" label="Back" onPress={() => router.back()} />} />
      </View>
    </View>
  )
}

const STATE_TINT = (state: FlowState, color: string, c: ReturnType<typeof useColors>) =>
  state === 'needs-you' ? c.warn : state === 'failed' ? c.danger : state === 'stopped' ? c.text3 : isActive(state) ? color : c.success

/** A small state pill: a dot and "Working", "Done", "Needs you"… */
function StatePill({ state, color }: { state: FlowState; color: string }) {
  const s = useStyles()
  const colors = useColors()
  const tint = STATE_TINT(state, color, colors)
  return (
    <View style={[s.pill, { backgroundColor: tint + '22' }]}>
      <View style={[s.pillDot, { backgroundColor: tint }]} />
      <Text style={[s.pillText, { color: tint }]}>{STATE_LABEL[state]}</Text>
    </View>
  )
}

/** The task's name, state, numbers and progress. */
function TaskTop({ task, big, onPress }: { task: FlowTask; big?: boolean; onPress?: () => void }) {
  const s = useStyles()
  const bots = new Set(task.nodes.map((n) => n.profile)).size
  const meta = [`${bots} bot${bots === 1 ? '' : 's'}`, task.steps ? `${task.steps} step${task.steps === 1 ? '' : 's'}` : '', duration(task.startedAt, task.endedAt), shortWhen(task.startedAt)]
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={{ gap: 10 }} accessibilityRole={onPress ? 'button' : undefined}>
      <View style={s.topRow}>
        <View style={[s.topDot, { backgroundColor: task.color }]} />
        <Text style={big ? s.bigTitle : s.smallTitle} numberOfLines={2}>{task.title}</Text>
        {onPress && <Icon name="chevron.right" size={13} color="#6b6b6b" />}
      </View>
      <View style={s.metaRow}>
        <StatePill state={task.state} color={task.color} />
        <Text style={s.meta} numberOfLines={1}>{meta.filter(Boolean).join(' · ')}</Text>
      </View>
      {task.progress && (
        <View style={s.progress}>
          <View style={[s.progressFill, { backgroundColor: task.color, width: `${Math.max(4, (task.progress.done / Math.max(1, task.progress.total)) * 100)}%` }]} />
        </View>
      )}
    </Pressable>
  )
}

/** What a bot did, as small icon pills: "3 searches", "2 pages", "1 file". */
function Actions({ node, color }: { node: FlowNode; color: string }) {
  const s = useStyles()
  const story = nodeStory(node)
  const sent = node.events.filter((e) => e.kind === 'sent').length
  if (!story.actions.length && !sent) return null
  return (
    <View style={s.actions}>
      {story.actions.slice(0, 4).map((a) => (
        <View key={a.kind} style={s.action}>
          <Icon name={a.icon as SFSymbol} size={11} color={color} />
          <Text style={s.actionText}>{a.label}</Text>
        </View>
      ))}
      {sent > 0 && (
        <View style={s.action}>
          <Icon name="arrow.up" size={11} color={color} />
          <Text style={s.actionText}>{sent} message{sent === 1 ? '' : 's'}</Text>
        </View>
      )}
    </View>
  )
}

/** One bot's part as a card: who, its role, state, what it did and what came out. */
function PartCard({ task, node, bot, name, onPress }: { task: FlowTask; node: FlowNode; bot?: (p: string) => Bot; name: (p: string) => string; onPress?: () => void }) {
  const s = useStyles()
  const colors = useColors()
  const [open, setOpen] = useState(false)
  const story = nodeStory(node)
  const parent = node.parent ? task.nodes.find((n) => n.key === node.parent) : undefined
  const role = !parent ? (task.origin === 'you' ? 'Lead' : `Lead · for ${name(task.origin)}`) : `Asked by ${name(parent.profile)}`
  const active = isActive(node.state)
  const text = active ? story.doing : story.result
  const [width, setWidth] = useState(0)
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={s.part} onLayout={(e) => setWidth(e.nativeEvent.layout.width - 28)} accessibilityRole={onPress ? 'button' : undefined}
      accessibilityHint={onPress ? "Shows this bot's side of the work" : undefined}>
      <View style={s.partHead}>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          {bot && <Text style={s.partName}>{name(node.profile)}</Text>}
          <Text style={s.partRole}>{[role, duration(node.startedAt, node.endedAt)].filter(Boolean).join(' · ')}</Text>
        </View>
        <StatePill state={node.state} color={task.color} />
      </View>
      {!!text && (
        <Pressable onPress={() => { if (!active && text.length > 120) { haptic('selection'); setOpen((v) => !v) } }}>
          <TaggedText style={[s.partText, active && { color: task.color }]} numberOfLines={open ? undefined : 3} size={14} text={text} />
        </Pressable>
      )}
      {!text && node.state === 'waiting' && <Text style={s.partQuiet}>{node.now}</Text>}
      <Actions node={node} color={colors.text3} />
      {story.chart && width > 0 && <CanvasChart chart={story.chart} color={task.color} width={width} height={CHART_H} />}
      {onPress && <View style={s.partOpen}><Icon name="chevron.right" size={12} color="#5e5e5e" /></View>}
    </Pressable>
  )
}

/**
 * How it went: every bot on one solid line in the task's colour, top to bottom in tree order. A teammate's card
 * branches off the line with a rounded elbow, indented under the bot that asked it.
 */
function Flow({ task, bot, name }: { task: FlowTask; bot: (p: string) => Bot; name: (p: string) => string }) {
  const s = useStyles()
  const STEP = 18
  const AV = 34
  return (
    <View>
      {task.nodes.map((node, i) => {
        const first = i === 0
        const last = i === task.nodes.length - 1
        const indent = Math.min(node.depth, 3) * STEP
        return (
          <View key={node.key} style={s.flowRow}>
            {/* The spine: one unbroken line through every card, from the lead's face to the last bot's. */}
            <View style={[s.spine, { backgroundColor: task.color, top: first ? AV / 2 : 0, bottom: last ? undefined : 0, height: last ? AV / 2 : undefined }]} />
            {indent > 0 && <View style={[s.elbow, { width: indent + 2, borderColor: task.color }]} />}
            <View style={[s.flowFace, { marginLeft: indent, borderColor: task.color }]}>
              <Avatar bot={bot(node.profile)} size={AV - 6} />
            </View>
            <View style={{ flex: 1, paddingBottom: last ? 0 : 14 }}>
              <PartCard task={task} node={node} bot={bot} name={name} onPress={() => openPart({ bot: node.profile, task: task.id })} />
            </View>
          </View>
        )
      })}
    </View>
  )
}

/** The result of a task (the lead's words, or the last teammate's) and the newest chart a bot drew. */
function Result({ task, bot, name }: { task: FlowTask; bot: (p: string) => Bot; name: (p: string) => string }) {
  const s = useStyles()
  const story = useMemo(() => taskStory(task), [task])
  const [open, setOpen] = useState(false)
  const [w, setW] = useState(0)
  if (!story.result && !story.chart) return null
  const done = !isActive(task.state)
  return (
    <View style={[s.result, { borderColor: task.color + '55' }]} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      <View style={s.resultHead}>
        {story.by && <Avatar bot={bot(story.by)} size={20} />}
        <Text style={s.resultLabel}>{done ? 'Result' : 'So far'}{story.by ? ` · ${name(story.by)}` : ''}</Text>
      </View>
      {!!story.result && (
        <Pressable onPress={() => { haptic('selection'); setOpen((v) => !v) }} disabled={story.result.length < 140}>
          <TaggedText style={s.resultText} numberOfLines={open ? undefined : 5} size={16} text={story.result} />
        </Pressable>
      )}
      {story.chart && w > 0 && <CanvasChart chart={story.chart} color={task.color} width={w - 32} height={CHART_H} />}
    </View>
  )
}

const ICON: Record<FlowEvent['kind'], SFSymbol> = {
  asked: 'person.crop.circle', received: 'arrow.down', sent: 'arrow.up', answer: 'arrowshape.turn.up.left', step: 'wrench.and.screwdriver',
  note: 'bubble.left', reply: 'checkmark', approval: 'hand.raised', error: 'exclamationmark.triangle',
}

function headline(event: FlowEvent, name: (p: string) => string): string {
  switch (event.kind) {
    case 'asked': return 'You asked'
    case 'received': return `From ${event.bot ? name(event.bot) : 'a teammate'}`
    case 'sent': return `To ${event.bot ? name(event.bot) : 'a teammate'}`
    case 'answer': return `${event.bot ? name(event.bot) : 'Teammate'} answered`
    case 'reply': return 'Replied'
    case 'note': return 'Update'
    case 'approval': return 'Asked for your OK'
    case 'error': return 'Problem'
    default: return event.text
  }
}

/** One line of a bot's activity: steps are one line with their icon; messages show their start. Tap for all. */
function EventRow({ event, color, name }: { event: FlowEvent; color: string; name: (p: string) => string }) {
  const s = useStyles()
  const colors = useColors()
  const [open, setOpen] = useState(false)
  const step = event.kind === 'step'
  const body = step ? undefined : withoutCanvas(event.text)
  const more = !!(body && body.length > 90) || !!event.input || !!event.output
  const icon = step ? (actionIcon(actionKind(event)) as SFSymbol) : ICON[event.kind]
  const tint = event.state === 'error' ? colors.danger : event.state === 'running' ? color : colors.text3
  return (
    <Pressable onPress={() => { if (more) { haptic('selection'); setOpen((v) => !v) } }} style={s.event} accessibilityRole={more ? 'button' : undefined}>
      <View style={s.eventIcon}><Icon name={icon} size={12} color={tint} /></View>
      <View style={{ flex: 1, gap: 3 }}>
        <View style={s.eventHead}>
          <TaggedText style={[s.eventTitle, (event.state === 'running' || !step) && { color: colors.text }]} numberOfLines={open ? undefined : 1} size={14}
            text={step ? event.text : headline(event, name)} />
          {event.state === 'running' ? <View style={[s.live, { backgroundColor: color }]} /> : event.ts ? <Text style={s.time}>{shortWhen(event.ts)}</Text> : null}
        </View>
        {!!body && (open
          ? <TaggedText style={s.eventBody} selectable size={14} text={body} />
          : <Text style={s.eventBody} numberOfLines={2}>{gist(body, 200)}</Text>)}
        {open && event.input && <Text style={s.io} selectable><Text style={s.ioLabel}>In  </Text>{event.input}</Text>}
        {open && event.output && <Text style={s.io} selectable><Text style={s.ioLabel}>Out  </Text>{event.output}</Text>}
      </View>
    </Pressable>
  )
}

/** A bot's full activity in one task, folded until you ask for it. */
function Activity({ node, color, name }: { node: FlowNode; color: string; name: (p: string) => string }) {
  const s = useStyles()
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  if (!node.events.length) return null
  const events = all ? node.events : node.events.slice(-EVENTS_FIRST)
  return (
    <View style={{ gap: 2 }}>
      <Pressable onPress={() => { haptic('selection'); setOpen((v) => !v) }} style={s.fold} accessibilityRole="button">
        <Text style={s.foldText}>{open ? 'Hide activity' : `Activity · ${node.events.length}`}</Text>
        <Icon name={open ? 'chevron.up' : 'chevron.down'} size={11} color="#7a7a7a" />
      </Pressable>
      {open && node.events.length > events.length && (
        <Pressable onPress={() => { haptic('selection'); setAll(true) }}><Text style={s.more}>Show {node.events.length - events.length} earlier</Text></Pressable>
      )}
      {open && events.map((e) => <EventRow key={e.id} event={e} color={color} name={name} />)}
      {open && all && node.events.length > EVENTS_FIRST && (
        <Pressable onPress={() => { haptic('selection'); setAll(false) }}><Text style={s.more}>Show less</Text></Pressable>
      )}
    </View>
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
          <Avatar bot={me} size={68} />
          <Text style={s.heroText}>
            {running.length ? `Working on ${running.length} task${running.length === 1 ? '' : 's'}` : mine.length ? 'Nothing running' : 'No tasks in the last two days'}
          </Text>
        </View>
        {ordered.map((t) => (
          <View key={t.id} style={s.section}>
            <TaskTop task={t} onPress={() => openPart({ task: t.id })} />
            {t.nodes.filter((n) => n.profile === profile).map((n) => (
              <View key={n.key} style={{ gap: 8 }}>
                <PartCard task={t} node={n} name={name} />
                <Activity node={n} color={t.color} name={name} />
              </View>
            ))}
          </View>
        ))}
      </Page>
    )
  }
  if (!task) {
    return (
      <Page title="Task">
        <Text style={s.meta}>This task is no longer on the Canvas.</Text>
      </Page>
    )
  }
  return (
    <Page title="Task">
      <TaskTop task={task} big />
      {!!task.asked && <Asked task={task} name={name} />}
      <Result task={task} bot={bot} name={name} />
      <View style={{ gap: 12 }}>
        <Text style={s.label}>How it went</Text>
        <Flow task={task} bot={bot} name={name} />
      </View>
    </Page>
  )
}

/** What was asked, as a short quote in the task's colour. Tap for all of it. */
function Asked({ task, name }: { task: FlowTask; name: (p: string) => string }) {
  const s = useStyles()
  const [open, setOpen] = useState(false)
  return (
    <Pressable onPress={() => { haptic('selection'); setOpen((v) => !v) }} style={[s.quote, { borderLeftColor: task.color }]} accessibilityRole="button">
      <Text style={s.label}>{task.origin === 'you' ? 'You asked' : `${name(task.origin)} asked`}</Text>
      <TaggedText style={s.quoteText} numberOfLines={open ? undefined : 3} size={15} text={withoutCanvas(task.asked)} />
    </Pressable>
  )
}

const useStyles = themedStyles((colors) => {
  const card = colors.scheme === 'dark' ? '#0e0e10' : colors.surface
  const line = colors.scheme === 'dark' ? '#1d1d20' : colors.groupLine
  return StyleSheet.create({
    hero: { alignItems: 'center', gap: 10, paddingVertical: 4 },
    heroText: { color: colors.text3, fontSize: 14 },
    section: { gap: 12 },
    topRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    topDot: { width: 12, height: 12, borderRadius: 6 },
    bigTitle: { color: colors.text, fontSize: 26, fontWeight: '700', flex: 1, letterSpacing: -0.3 },
    smallTitle: { color: colors.text, fontSize: 18, fontWeight: '600', flex: 1 },
    metaRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    meta: { color: colors.text3, fontSize: 13, flexShrink: 1 },
    progress: { height: 4, borderRadius: 2, backgroundColor: colors.subtle, overflow: 'hidden' },
    progressFill: { height: 4, borderRadius: 2 },
    pill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 24, paddingHorizontal: 9, borderRadius: 12 },
    pillDot: { width: 6, height: 6, borderRadius: 3 },
    pillText: { fontSize: 12, fontWeight: '600' },
    label: { color: colors.text3, fontSize: 12, fontWeight: '600', letterSpacing: 0.3 },
    quote: { borderLeftWidth: 3, paddingLeft: 12, paddingVertical: 2, gap: 4 },
    quoteText: { color: colors.text2, fontSize: 15, lineHeight: 21 },
    result: { backgroundColor: card, borderRadius: 20, borderWidth: 1, padding: 16, gap: 12 },
    resultHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    resultLabel: { color: colors.text3, fontSize: 12, fontWeight: '600' },
    resultText: { color: colors.text, fontSize: 16, lineHeight: 23 },
    flowRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    spine: { position: 'absolute', left: 16, width: 2, borderRadius: 1, opacity: 0.6 },
    elbow: { position: 'absolute', left: 16, top: 0, height: 18, borderLeftWidth: 2, borderBottomWidth: 2, borderBottomLeftRadius: 12, opacity: 0.6 },
    flowFace: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.scheme === 'dark' ? '#000' : colors.bg },
    part: { backgroundColor: card, borderRadius: 18, borderWidth: 1, borderColor: line, padding: 14, gap: 10 },
    partHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    partName: { color: colors.text, fontSize: 15, fontWeight: '600' },
    partRole: { color: colors.text4, fontSize: 12, flexShrink: 1 },
    partText: { color: colors.text, fontSize: 14, lineHeight: 20 },
    partQuiet: { color: colors.text3, fontSize: 13 },
    partOpen: { position: 'absolute', right: 12, bottom: 14 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingRight: 18 },
    action: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 24, paddingHorizontal: 9, borderRadius: 12, backgroundColor: colors.subtle },
    actionText: { color: colors.text2, fontSize: 12 },
    fold: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6 },
    foldText: { color: colors.text3, fontSize: 13, fontWeight: '500' },
    event: { flexDirection: 'row', gap: 10, paddingVertical: 7 },
    eventIcon: { width: 24, height: 24, borderRadius: 8, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' },
    eventHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 24 },
    eventTitle: { color: colors.text2, fontSize: 14, flex: 1 },
    eventBody: { color: colors.text3, fontSize: 13, lineHeight: 18 },
    time: { color: colors.text4, fontSize: 11 },
    live: { width: 8, height: 8, borderRadius: 4 },
    io: { color: colors.code, fontSize: 12, fontFamily: 'Menlo', lineHeight: 16 },
    ioLabel: { color: colors.text3, fontSize: 11, fontWeight: '700' },
    more: { color: colors.link, fontSize: 13, paddingVertical: 4 },
  })
})
