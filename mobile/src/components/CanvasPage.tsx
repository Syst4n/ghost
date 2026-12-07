/**
 * The Canvas page, right of Home: the live workflow of your bots (Owner's drawing, 7 Dec 2026).
 *
 * - Nothing running: every bot floats as a glass bubble, as before.
 * - A task running: the bots with no part in it shrink and slide together into the top-left corner; the bots
 *   working on it grow into a tree under the task's name (the lead on top, the teammates it messaged below),
 *   joined by lines in the task's colour with dots that carry the data down to a teammate and its answer back
 *   up. Working bots glow; a ring around each bot has one coloured part per task it is in. Under each tree, the
 *   last few things that happened, outlined in the task's colour. The page scrolls when the trees get long.
 * - Tap a bot for its own side of the work (canvas-detail); hold it to open its chat. Tap a task's name for the
 *   whole task. Finished tasks are listed under the trees, newest first.
 *
 * Everything comes from the bots' live chats (lib/flows.ts → shared app/src/lib/workflow.ts), and where things
 * go from the shared app/src/lib/canvasLayout.ts, which also has the landscape layout for the PC and the Mac.
 * Each bot is one view that moves between the float, the corner and the trees, so it glides instead of jumping.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent, type ScrollViewInstance } from 'react-native'
import Animated, { Easing, ReduceMotion, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming, type SharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Circle, Path } from 'react-native-svg'
import { router } from 'expo-router'
import type { Bot } from '@shared/types'
import { findBot } from '@shared/lib/agents'
import { FEED_ROW, HEAD_H, LABEL_H, layoutCanvas, type Placed, type Wire } from '@shared/lib/canvasLayout'
import { ACTIVITY, duration, eventLine, isActive, latestEvents, STATE_LABEL, tasksByBot, type FlowNode, type FlowTask } from '@shared/lib/workflow'
import { TaggedText } from './Markdown'
import { useGroove } from '../lib/store'
import { setCanvasShowing, useFlows } from '../lib/flows'
import { haptic } from '../lib/haptics'
import { shortWhen } from '../lib/when'
import { Avatar } from './Avatar'
import { Glass } from './Glass'
import { Icon } from './Icon'
import { PressScale } from './Motion'
import { BAR_H } from './TabBar'
import { useColors, themedStyles } from '../theme'

/** Each bubble is drawn at this size and scaled, so growing and shrinking is one smooth transform. */
const BASE = 100
const BOX = BASE + 24
const glide = { damping: 20, stiffness: 120, mass: 1, reduceMotion: ReduceMotion.System }

const stranger = (profile: string): Bot => ({ profile, name: profile, role: '', section: null, featured: false, hidden: false, color: '#8e8e93',
  shape: 'pebble', order: 0, avatar: null, description: '', model: { provider: '', model: '' }, preview: null, lastActive: 0 } as unknown as Bot)

function openDetail(params: { bot?: string; task?: string }) {
  haptic('selection')
  router.push({ pathname: '/canvas-detail', params })
}

function openChat(profile: string) {
  haptic('hold')
  useGroove.getState().openChat(profile)
  router.push({ pathname: '/chat/[profile]', params: { profile } })
}

/** The coloured parts of the ring around a bot: one per running task it has a part in. */
function Ring({ colors, size }: { colors: string[]; size: number }) {
  if (!colors.length) return null
  const r = size / 2 - 2
  const c = 2 * Math.PI * r
  const gap = colors.length > 1 ? 10 : 0
  const part = c / colors.length
  return (
    <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
      {colors.map((color, i) => (
        <Circle key={i} cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={4} fill="none" strokeLinecap="round"
          strokeDasharray={`${Math.max(1, part - gap)} ${c}`} strokeDashoffset={-part * i} rotation={-90} origin={`${size / 2}, ${size / 2}`} />
      ))}
    </Svg>
  )
}

/** One bot. It glides (spring) between floating, the corner dock and its place in a tree. */
const BotNode = memo(function BotNode({ spot, bot, rings, node, unread, moving, still }: {
  spot: Placed; bot: Bot; rings: string[]; node?: FlowNode; unread: boolean; moving: boolean; still: boolean
}) {
  const s = useStyles()
  const colors = useColors()
  const x = useSharedValue(spot.x)
  const y = useSharedValue(spot.y)
  const size = useSharedValue(spot.size)
  const drift = useSharedValue(spot.mode === 'float' ? 1 : 0)
  const t = useSharedValue(0)
  const pulse = useSharedValue(0)
  const working = node?.state === 'working'
  useEffect(() => {
    const how = still ? { duration: 0 } : undefined
    x.value = how ? spot.x : withSpring(spot.x, glide)
    y.value = how ? spot.y : withSpring(spot.y, glide)
    size.value = how ? spot.size : withSpring(spot.size, glide)
    drift.value = withTiming(spot.mode === 'float' ? 1 : 0, { duration: 500, reduceMotion: ReduceMotion.System })
  }, [spot.x, spot.y, spot.size, spot.mode, still, x, y, size, drift])
  const loop = spot.drift
  useEffect(() => {
    if (!moving || !loop) { cancelAnimation(t); return }
    t.value = withRepeat(withTiming(t.value + 1, { duration: loop.ms, easing: Easing.linear, reduceMotion: ReduceMotion.Never }), -1, false)
    return () => cancelAnimation(t)
  }, [moving, loop, t])
  useEffect(() => {
    if (!working || still) { cancelAnimation(pulse); pulse.value = withTiming(working ? 0.6 : 0, { duration: 300 }); return }
    pulse.value = withRepeat(withSequence(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.sin) }), withTiming(0.2, { duration: 900, easing: Easing.inOut(Easing.sin) })), -1, false)
    return () => cancelAnimation(pulse)
  }, [working, still, pulse])
  const dx = loop?.dx ?? 0
  const dy = loop?.dy ?? 0
  const phase = loop?.phase ?? 0
  const bubble = useAnimatedStyle(() => {
    const a = t.value * Math.PI * 2 + phase
    const fx = Math.sin(a) * dx * drift.value
    const fy = (Math.sin(a * 2 + 1) * dy * 0.6 + Math.cos(a) * dy * 0.4) * drift.value
    const k = size.value / BASE
    return { transform: [{ translateX: x.value + size.value / 2 - BOX / 2 + fx }, { translateY: y.value + size.value / 2 - BOX / 2 + fy }, { scale: k }] }
  })
  const glow = useAnimatedStyle(() => ({ opacity: pulse.value * 0.55, transform: [{ scale: 1 + pulse.value * 0.1 }] }))
  const labelW = spot.labelW ?? spot.size + 24
  const label = useAnimatedStyle(() => {
    const a = t.value * Math.PI * 2 + phase
    const fx = Math.sin(a) * dx * drift.value
    const fy = (Math.sin(a * 2 + 1) * dy * 0.6 + Math.cos(a) * dy * 0.4) * drift.value
    return { transform: [{ translateX: x.value + size.value / 2 - labelW / 2 + fx }, { translateY: y.value + size.value + 6 + fy }] }
  })
  // Keep the task's colour while the glow fades out after the bot's part ends.
  const lastGlow = useRef(colors.actionBlue)
  if (rings[0]) lastGlow.current = rings[0]
  const glowColor = lastGlow.current
  const press = () => openDetail({ bot: spot.profile, ...(spot.task ? { task: spot.task } : {}) })
  const tasks = rings.length
  return (
    <>
      <Animated.View style={[s.box, bubble]} pointerEvents="box-none">
        <Animated.View style={[s.glow, { backgroundColor: glowColor }, glow]} pointerEvents="none" />
        <PressScale scaleTo={0.92} onPress={press} onLongPress={() => openChat(spot.profile)} delayLongPress={380} style={s.press}
          accessibilityRole="button" accessibilityLabel={`${bot.name}${node ? `, ${STATE_LABEL[node.state]}` : ''}${tasks > 1 ? `, ${tasks} tasks` : ''}`}
          accessibilityHint="Shows what this bot is doing. Hold to open its chat.">
          <Glass style={s.circle}>
            <Avatar bot={bot} size={62} />
          </Glass>
          <Ring colors={rings} size={BASE + 12} />
        </PressScale>
        {tasks > 1 && <View style={[s.count, { backgroundColor: rings[1] }]} pointerEvents="none"><Text style={s.countText}>{tasks}</Text></View>}
        {node?.state === 'needs-you' && <View style={[s.badge, { backgroundColor: '#F5A524' }]} pointerEvents="none"><Icon name="hand.raised" size={22} color="#1a1a1a" /></View>}
        {unread && <View style={s.dot} pointerEvents="none" />}
      </Animated.View>
      {spot.mode !== 'dock' && (
        <Animated.View style={[s.label, { width: labelW }, label]} pointerEvents="none">
          <Text style={s.name} numberOfLines={1}>{bot.name}</Text>
          {spot.mode === 'tree' && !!node?.now && (
            <Text style={[s.now, node.state === 'working' && { color: colors.text2 }]} numberOfLines={1}>{node.now}</Text>
          )}
        </Animated.View>
      )}
    </>
  )
})

/** A point part-way along a wire (worklet copy of canvasLayout.along). */
function along(points: [number, number][], t: number): [number, number] {
  'worklet'
  let total = 0
  for (let i = 1; i < points.length; i++) total += Math.abs(points[i]![0] - points[i - 1]![0]) + Math.abs(points[i]![1] - points[i - 1]![1])
  let left = Math.max(0, Math.min(1, t)) * total
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    const len = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1])
    if (left <= len || i === points.length - 1) {
      const f = len ? left / len : 0
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
    }
    left -= len
  }
  return points[0] ?? [0, 0]
}

/** A dot of data travelling along a wire: down to the teammate, or its answer back up to the bot that asked. */
function DataDot({ wire, offset, run }: { wire: Wire; offset: number; run: boolean }) {
  const t = useSharedValue(offset)
  const length = wire.points.reduce((sum, p, i) => (i ? sum + Math.abs(p[0] - wire.points[i - 1]![0]) + Math.abs(p[1] - wire.points[i - 1]![1]) : 0), 0)
  useEffect(() => {
    if (!run) { cancelAnimation(t); return }
    t.value = offset
    t.value = withDelay(offset * 900, withRepeat(withTiming(1, { duration: Math.max(900, length * 9), easing: Easing.inOut(Easing.quad), reduceMotion: ReduceMotion.Never }), -1, false))
    return () => cancelAnimation(t)
  }, [run, offset, length, t])
  const points = wire.points
  const up = wire.flow === 'up'
  const style = useAnimatedStyle(() => {
    const [px, py] = along(points, up ? 1 - t.value : t.value)
    return { transform: [{ translateX: px - 5 }, { translateY: py - 5 }], opacity: run ? 1 : 0 }
  })
  return <Animated.View pointerEvents="none" style={[dotStyle.dot, { backgroundColor: wire.color, shadowColor: wire.color }, style]} />
}
const dotStyle = StyleSheet.create({ dot: { position: 'absolute', left: 0, top: 0, width: 10, height: 10, borderRadius: 5, shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } } })

function Wires({ wires, width, height, run }: { wires: Wire[]; width: number; height: number; run: boolean }) {
  const colors = useColors()
  return (
    <>
      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        {wires.map((w) => {
          const d = w.points.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ')
          const color = w.state === 'failed' ? colors.danger : w.color
          return <Path key={w.key} d={d} stroke={color} strokeWidth={w.state === 'active' ? 2.5 : 2} fill="none" strokeLinejoin="round" strokeLinecap="round"
            strokeDasharray={w.state === 'active' ? '7 6' : w.state === 'failed' ? '3 5' : undefined} opacity={w.state === 'delivered' ? 0.45 : w.state === 'answered' ? 0.8 : 1} />
        })}
      </Svg>
      {wires.filter((w) => w.state === 'active').flatMap((w) => [0, 0.5].map((o) => <DataDot key={`${w.key}-${o}`} wire={w} offset={o} run={run} />))}
    </>
  )
}

/** The task's name in its colour over its tree, with how far along it is. Tap for the whole task. */
function TaskHead({ task, x, y, width }: { task: FlowTask; x: number; y: number; width: number }) {
  const s = useStyles()
  const busy = task.state === 'working'
  const pulse = useSharedValue(1)
  useEffect(() => {
    if (!busy) { cancelAnimation(pulse); pulse.value = 1; return }
    pulse.value = withRepeat(withSequence(withTiming(0.55, { duration: 700 }), withTiming(1, { duration: 700 })), -1, false)
    return () => cancelAnimation(pulse)
  }, [busy, pulse])
  const dot = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }] }))
  // Short so the task's name keeps the room: progress when known, else the state, then how long it has run.
  const meta = [busy && task.progress?.label ? task.progress.label : STATE_LABEL[task.state], duration(task.startedAt, task.endedAt)].filter(Boolean).join(' · ')
  return (
    <Pressable style={[s.head, { left: x, top: y, width }]} onPress={() => openDetail({ task: task.id })} accessibilityRole="button" accessibilityLabel={`${task.title}, ${meta}`}>
      <View style={s.headRow}>
        <Animated.View style={[s.taskDot, { backgroundColor: task.color }, dot]} />
        <Text style={s.headTitle} numberOfLines={1}>{task.title}</Text>
        <Text style={s.headMeta} numberOfLines={1}>{meta}</Text>
      </View>
      <View style={s.bar}>
        {task.progress
          ? <View style={[s.barFill, { backgroundColor: task.color, width: `${Math.max(6, (task.progress.done / Math.max(1, task.progress.total)) * 100)}%` }]} />
          : <View style={[s.barFill, { backgroundColor: task.color, width: '100%', opacity: 0.25 }]} />}
      </View>
    </Pressable>
  )
}

/** The newest few things that happened in a task, outlined in its colour. Tap one for that bot's side. */
function Feed({ task, x, y, width, name, bot }: { task: FlowTask; x: number; y: number; width: number; name: (p: string) => string; bot: (p: string) => Bot }) {
  const s = useStyles()
  const rows = latestEvents(task, FEED_MAX, ACTIVITY)
  return (
    <>
      {rows.map(({ node, event }, i) => (
        <Pressable key={event.id} onPress={() => openDetail({ bot: node.profile, task: task.id })}
          style={[s.feed, { left: x, top: y + i * FEED_ROW, width, borderColor: task.color + 'aa', backgroundColor: task.color + '14' }]}>
          <Avatar bot={bot(node.profile)} size={22} />
          <TaggedText style={s.feedText} numberOfLines={1} size={14} text={eventLine(event, name, 80)} before={<Text style={s.feedWho}>{name(node.profile)} </Text>} />
          {event.state === 'running' ? <View style={[s.liveDot, { backgroundColor: task.color }]} /> : event.ts ? <Text style={s.feedTime}>{shortWhen(event.ts)}</Text> : null}
        </Pressable>
      ))}
    </>
  )
}

/** At most this many activity lines under a running task. */
const FEED_MAX = 2
/** Finished tasks drawn at first, and how many more each tap adds. */
const DONE_FIRST = 8
const DONE_STEP = 16

export function CanvasPage({ active }: { active: boolean }) {
  const s = useStyles()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const still = useReducedMotion()
  const bots = useGroove((st) => st.bots)
  const unread = useGroove((st) => st.unread)
  const tasks = useFlows((st) => st.tasks)
  const markSeen = useFlows((st) => st.markSeen)
  const scroll = useRef<ScrollViewInstance>(null)
  const [area, setArea] = useState<{ w: number; h: number } | null>(null)
  const [listY, setListY] = useState(0)

  // Looking at the Canvas reads its new tasks (the number on the tab goes).
  useEffect(() => { if (active) markSeen() }, [active, tasks, markSeen])
  useEffect(() => { setCanvasShowing(active); return () => setCanvasShowing(false) }, [active])
  // The finished list is drawn a few rows at a time.
  const [doneCount, setDoneCount] = useState(DONE_FIRST)

  const bottomPad = Math.max(insets.bottom, 12) + BAR_H + 24
  const visible = useMemo(() => bots.filter((b) => !b.hidden).map((b) => b.profile), [bots])
  const running = useMemo(() => tasks.filter((t) => isActive(t.state)).sort((a, b) => a.startedAt - b.startedAt), [tasks])
  const finished = useMemo(() => tasks.filter((t) => !isActive(t.state)).sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt)), [tasks])
  const layout = useMemo(() => (area ? layoutCanvas({ width: area.w, height: area.h - bottomPad, bots: visible, tasks: running, feedRows: (t) => latestEvents(t, FEED_MAX, ACTIVITY).length }) : null),
    [area, visible, running, bottomPad])
  const load = useMemo(() => tasksByBot(tasks), [tasks])
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])
  const bot = (p: string) => findBot(bots, p) ?? stranger(p)
  const name = (p: string) => bot(p).name
  const nodeOf = (spot: Placed): FlowNode | undefined => {
    if (!spot.task) return undefined
    return byId.get(spot.task)?.nodes.find((n) => n.profile === spot.profile && (spot.home || spot.key.endsWith(`|${n.key}`)))
  }
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    if (!area || Math.abs(area.w - width) > 1 || Math.abs(area.h - height) > 1) setArea({ w: width, h: height })
  }
  const goTo = (task: FlowTask) => {
    haptic('selection')
    const block = layout?.blocks.find((b) => b.task === task.id)
    if (block) scroll.current?.scrollTo({ y: Math.max(0, block.y - 8), animated: true })
    else openDetail({ task: task.id })
  }

  return (
    <View style={s.screen}>
      <View style={[s.top, { paddingTop: insets.top + 14 }]}>
        <Text style={s.title}>Canvas</Text>
        {(running.length > 0 || finished.length > 0) && (
          <View style={s.chips}>
            {running.slice(0, 4).map((t) => (
              <PressScale key={t.id} onPress={() => goTo(t)} style={[s.chip, { borderColor: t.color + '88' }]} accessibilityRole="button" accessibilityLabel={`${t.title}, ${STATE_LABEL[t.state]}`}>
                <View style={[s.chipDot, { backgroundColor: t.color }]} />
                <Text style={s.chipText} numberOfLines={1}>{t.title}</Text>
              </PressScale>
            ))}
            {running.length > 4 && <View style={s.chip}><Text style={s.chipText}>+{running.length - 4}</Text></View>}
            {finished.length > 0 && (
              <PressScale onPress={() => { haptic('selection'); scroll.current?.scrollTo({ y: Math.max(0, listY - 8), animated: true }) }} style={s.chip}
                accessibilityRole="button" accessibilityLabel={`${finished.length} finished tasks`}>
                <Icon name="checkmark" size={12} color={colors.text3} />
                <Text style={[s.chipText, { color: colors.text3 }]}>{finished.length} done</Text>
              </PressScale>
            )}
          </View>
        )}
      </View>
      <View style={s.field} onLayout={onLayout}>
        {layout && area && (
          <ScrollView ref={scroll} style={StyleSheet.absoluteFill} contentContainerStyle={{ paddingBottom: bottomPad }} showsVerticalScrollIndicator={false}>
            <View style={{ width: area.w, height: layout.height }}>
              {layout.dock && (
                <View style={[s.dock, { left: layout.dock.x - 8, top: layout.dock.y - 6, width: layout.dock.width + 16, height: layout.dock.height + 12 }]} pointerEvents="none" />
              )}
              <Wires wires={layout.wires} width={area.w} height={layout.height} run={active && !still} />
              {layout.blocks.map((b) => {
                const task = byId.get(b.task)
                if (!task) return null
                return (
                  <View key={b.task} style={StyleSheet.absoluteFill} pointerEvents="box-none">
                    <TaskHead task={task} x={b.x} y={b.y} width={b.width} />
                    <Feed task={task} x={b.x} y={b.feedY} width={b.width} name={name} bot={bot} />
                  </View>
                )
              })}
              {layout.nodes.map((spot) => (
                <BotNode key={spot.key} spot={spot} bot={bot(spot.profile)} node={nodeOf(spot)} unread={!!unread[spot.profile]}
                  rings={(load[spot.profile] ?? []).map((t) => t.color)} moving={active && !still && spot.mode === 'float'} still={still} />
              ))}
              {!visible.length && <Text style={[s.empty, { color: colors.text3 }]}>Your bots will float here.</Text>}
            </View>
            {finished.length > 0 && (
              <View style={s.done} onLayout={(e) => setListY(e.nativeEvent.layout.y)}>
                <Text style={s.doneHead}>Completed</Text>
                {finished.slice(0, doneCount).map((t) => {
                  const others = [...new Set(t.nodes.map((n) => n.profile))].filter((p) => p !== t.lead)
                  return (
                    <PressScale key={t.id} onPress={() => openDetail({ task: t.id })} style={s.doneRow} accessibilityRole="button">
                      <View style={[s.doneStripe, { backgroundColor: t.color }]} />
                      <Avatar bot={bot(t.lead)} size={30} />
                      <View style={s.doneBody}>
                        <Text style={s.doneTitle} numberOfLines={1}>{t.title}</Text>
                        <Text style={s.doneMeta} numberOfLines={1}>
                          {[name(t.lead) + (others.length ? ` + ${others.length}` : ''), t.steps ? `${t.steps} steps` : '', duration(t.startedAt, t.endedAt),
                            t.state !== 'done' ? STATE_LABEL[t.state] : ''].filter(Boolean).join(' · ')}
                        </Text>
                      </View>
                      <Text style={s.doneTime}>{shortWhen(t.endedAt ?? t.startedAt)}</Text>
                    </PressScale>
                  )
                })}
                {finished.length > DONE_FIRST && (
                  <Pressable onPress={() => { haptic('selection'); setDoneCount((n) => (n >= finished.length ? DONE_FIRST : n + DONE_STEP)) }}
                    style={s.moreRow} accessibilityRole="button">
                    <Text style={s.moreText}>{doneCount >= finished.length ? 'Show less' : `Show ${Math.min(DONE_STEP, finished.length - doneCount)} more`}</Text>
                  </Pressable>
                )}
              </View>
            )}
          </ScrollView>
        )}
      </View>
    </View>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  top: { alignItems: 'center', paddingBottom: 6, gap: 10 },
  title: { color: colors.text, fontSize: 17, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6, paddingHorizontal: 14, maxHeight: 64, overflow: 'hidden' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 28, borderRadius: 14, borderWidth: 1, borderColor: colors.groupLine, backgroundColor: colors.surface, maxWidth: 200 },
  chipDot: { width: 9, height: 9, borderRadius: 5 },
  chipText: { color: colors.text, fontSize: 13, fontWeight: '500', flexShrink: 1 },
  field: { flex: 1 },
  dock: { position: 'absolute', borderRadius: 22, backgroundColor: colors.subtle },
  box: { position: 'absolute', left: 0, top: 0, width: BOX, height: BOX, alignItems: 'center', justifyContent: 'center' },
  glow: { position: 'absolute', width: BASE + 18, height: BASE + 18, borderRadius: (BASE + 18) / 2 },
  press: { width: BASE + 12, height: BASE + 12, alignItems: 'center', justifyContent: 'center' },
  circle: { width: BASE, height: BASE, borderRadius: BASE / 2, alignItems: 'center', justifyContent: 'center' },
  count: { position: 'absolute', right: 6, top: 6, minWidth: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: colors.bg },
  countText: { color: '#111', fontSize: 15, fontWeight: '700' },
  badge: { position: 'absolute', right: 4, bottom: 4, width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: colors.bg },
  dot: { position: 'absolute', left: 14, top: 10, width: 22, height: 22, borderRadius: 11, backgroundColor: '#3B8CF5', borderWidth: 4, borderColor: colors.bg },
  label: { position: 'absolute', left: 0, top: 0, alignItems: 'center', height: LABEL_H - 6 },
  name: { color: colors.text2, fontSize: 13, fontWeight: '500', maxWidth: '100%' },
  now: { color: colors.text4, fontSize: 11, marginTop: 2, maxWidth: '100%' },
  head: { position: 'absolute', height: HEAD_H - 6, justifyContent: 'center', gap: 7 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  taskDot: { width: 11, height: 11, borderRadius: 6 },
  headTitle: { color: colors.text, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  headMeta: { color: colors.text3, fontSize: 12, marginLeft: 'auto', flexShrink: 0, maxWidth: '50%' },
  bar: { height: 3, borderRadius: 2, backgroundColor: colors.subtle, overflow: 'hidden' },
  barFill: { height: 3, borderRadius: 2 },
  feed: { position: 'absolute', height: FEED_ROW - 8, borderRadius: 12, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10 },
  feedText: { color: colors.text2, fontSize: 13, flex: 1 },
  feedWho: { color: colors.text, fontWeight: '600' },
  feedTime: { color: colors.text4, fontSize: 11 },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  empty: { textAlign: 'center', marginTop: 80, fontSize: 15 },
  done: { paddingHorizontal: 16, paddingTop: 8, gap: 2 },
  moreRow: { paddingVertical: 12, alignItems: 'center' },
  moreText: { color: colors.link, fontSize: 15, fontWeight: '500' },
  doneHead: { color: colors.text3, fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, paddingBottom: 6 },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  doneStripe: { width: 4, alignSelf: 'stretch', borderRadius: 2 },
  doneBody: { flex: 1, gap: 2 },
  doneTitle: { color: colors.text, fontSize: 15, fontWeight: '500' },
  doneMeta: { color: colors.text3, fontSize: 12 },
  doneTime: { color: colors.text4, fontSize: 12 },
}))

export type { SharedValue }
