/**
 * The Canvas page, right of Home: the live workflow of your bots (Owner's drawing, 7 Dec 2026; redesigned 8 Dec).
 *
 * - Black, calm, readable. Nothing running: every bot floats as a glass bubble, as before.
 * - A task running: the bots with no part in it shrink into the top-left corner; the bots working on it grow into
 *   a tree under the task's name (the lead on top, the teammates it messaged below), joined by solid lines with
 *   rounded corners in the task's colour. While a message or an answer is on its way, a pulse of light runs along
 *   the line from the sender to the receiver. Working bots breathe on the same beat.
 * - Under each bot: its name and what it is doing (an icon and a few words), never its chat text.
 * - Under each tree: one card, either what is happening right now or someone waiting for your OK, and a bot's
 *   chart when it drew one (```canvas blocks, app/src/lib/canvasStory.ts).
 * - Finished tasks are tiles: the task, who worked on it, and what came out (or its chart).
 * - Tap a bot for its side of the work, a task's name or tile for the whole task (canvas-detail); hold a bot for
 *   its chat.
 *
 * Everything comes from the bots' live chats (lib/flows.ts → shared app/src/lib/workflow.ts), where things go
 * from the shared app/src/lib/canvasLayout.ts (also landscape, for the PC and the Mac later).
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent, type ScrollViewInstance } from 'react-native'
import Animated, { Easing, ReduceMotion, cancelAnimation, useAnimatedProps, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Circle, Path } from 'react-native-svg'
import type { SFSymbol } from 'expo-symbols'
import { router } from 'expo-router'
import type { Bot } from '@shared/types'
import { findBot } from '@shared/lib/agents'
import { HEAD_H, LABEL_H, WIRE_RADIUS, layoutCanvas, roundedPath, type Placed, type Wire } from '@shared/lib/canvasLayout'
import { actionIcon, actionKind, nodeStory, taskNow, taskStory } from '@shared/lib/canvasStory'
import { duration, isActive, STATE_LABEL, tasksByBot, type FlowNode, type FlowTask } from '@shared/lib/workflow'
import { TaggedText } from './Markdown'
import { useGroove } from '../lib/store'
import { setCanvasShowing, useFlows } from '../lib/flows'
import { haptic } from '../lib/haptics'
import { shortWhen } from '../lib/when'
import { Avatar } from './Avatar'
import { CanvasChart, CHART_H } from './CanvasChart'
import { Glass } from './Glass'
import { Icon } from './Icon'
import { PressScale } from './Motion'
import { BAR_H } from './TabBar'
import { useColors, themedStyles, type Palette } from '../theme'

/** Each bubble is drawn at this size and scaled, so growing and shrinking is one smooth transform. */
const BASE = 100
const BOX = BASE + 24
/** One beat for everything that moves on the Canvas: the glow of a working bot and the pulses on the lines. */
export const BEAT = 1800
const glide = { damping: 22, stiffness: 110, mass: 1, reduceMotion: ReduceMotion.System }

/** The Canvas is black in dark mode (Owner, 8 Dec), and keeps the light page in light mode. */
export const canvasBg = (colors: Palette) => (colors.scheme === 'dark' ? '#000000' : colors.bg)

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
        <Circle key={i} cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={3} fill="none" strokeLinecap="round"
          strokeDasharray={`${Math.max(1, part - gap)} ${c}`} strokeDashoffset={-part * i} rotation={-90} origin={`${size / 2}, ${size / 2}`} />
      ))}
    </Svg>
  )
}

/** The icon for what a bot is doing in a task. */
function nowIcon(node: FlowNode): SFSymbol {
  if (node.state === 'needs-you') return 'hand.raised'
  if (node.state === 'waiting') return 'clock'
  if (node.state === 'failed') return 'exclamationmark.triangle'
  if (!isActive(node.state)) return 'checkmark'
  const step = [...node.events].reverse().find((e) => e.kind === 'step')
  return (step ? actionIcon(actionKind(step)) : 'ellipsis') as SFSymbol
}

/** One bot. It glides (spring) between floating, the corner dock and its place in a tree. */
const BotNode = memo(function BotNode({ spot, bot, rings, node, unread, moving, still, bg }: {
  spot: Placed; bot: Bot; rings: string[]; node?: FlowNode; unread: boolean; moving: boolean; still: boolean; bg: string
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
    // Breathes on the Canvas's beat, so working bots and the pulses on the lines move together.
    pulse.value = withRepeat(withSequence(withTiming(1, { duration: BEAT / 2, easing: Easing.inOut(Easing.sin) }), withTiming(0.15, { duration: BEAT / 2, easing: Easing.inOut(Easing.sin) })), -1, false)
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
  const glow = useAnimatedStyle(() => ({ opacity: pulse.value * 0.5, transform: [{ scale: 1 + pulse.value * 0.12 }] }))
  const labelW = spot.labelW ?? spot.size + 24
  const label = useAnimatedStyle(() => {
    const a = t.value * Math.PI * 2 + phase
    const fx = Math.sin(a) * dx * drift.value
    const fy = (Math.sin(a * 2 + 1) * dy * 0.6 + Math.cos(a) * dy * 0.4) * drift.value
    return { transform: [{ translateX: x.value + size.value / 2 - labelW / 2 + fx }, { translateY: y.value + size.value * 1.08 + 4 + fy }] }
  })
  // Keep the task's colour while the glow fades out after the bot's part ends.
  const lastGlow = useRef(colors.actionBlue)
  if (rings[0]) lastGlow.current = rings[0]
  const glowColor = lastGlow.current
  const press = () => openDetail({ bot: spot.profile, ...(spot.task ? { task: spot.task } : {}) })
  const tasks = rings.length
  const tint = node?.state === 'needs-you' ? colors.warn : node?.state === 'failed' ? colors.danger : node?.state === 'working' ? rings[0] ?? colors.text2 : colors.text3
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
        {tasks > 1 && <View style={[s.count, { backgroundColor: rings[1], borderColor: bg }]} pointerEvents="none"><Text style={s.countText}>{tasks}</Text></View>}
        {node?.state === 'needs-you' && <View style={[s.badge, { backgroundColor: colors.warn, borderColor: bg }]} pointerEvents="none"><Icon name="hand.raised" size={22} color="#1a1a1a" /></View>}
        {unread && <View style={[s.dot, { borderColor: bg }]} pointerEvents="none" />}
      </Animated.View>
      {spot.mode !== 'dock' && (
        <Animated.View style={[s.label, { width: labelW }, label]} pointerEvents="none">
          {/* The label has the page's own colour behind it, so a line from this bot runs behind its name. */}
          <View style={[s.labelPill, { backgroundColor: bg }]}>
            <Text style={s.name} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{bot.name}</Text>
            {spot.mode === 'tree' && !!node && (
              <View style={s.nowRow}>
                <Icon name={nowIcon(node)} size={10} color={tint} />
                <Text style={[s.now, { color: node.state === 'working' ? colors.text2 : colors.text4 }]} numberOfLines={1}>{nodeStory(node).doing ?? node.now}</Text>
              </View>
            )}
          </View>
        </Animated.View>
      )}
    </>
  )
})

const AnimatedPath = Animated.createAnimatedComponent(Path)

/**
 * A pulse of light that runs along a line from the bot that sent to the bot that gets it (down to a teammate, or
 * its answer back up), then rests, on the Canvas's beat. It is the same line drawn again with one short dash that
 * slides along it; a wider, fainter copy under it is the glow.
 */
function Pulse({ wire, run, delay }: { wire: Wire; run: boolean; delay: number }) {
  const len = wire.length
  const dash = Math.min(70, Math.max(26, len * 0.35))
  const t = useSharedValue(0)
  useEffect(() => {
    if (!run) { cancelAnimation(t); t.value = 0; return }
    t.value = 0
    t.value = withDelay(delay, withRepeat(withSequence(
      withTiming(1, { duration: BEAT * 0.8, easing: Easing.inOut(Easing.cubic), reduceMotion: ReduceMotion.Never }),
      withTiming(1, { duration: BEAT * 0.2 }),
      withTiming(0, { duration: 0 }),
    ), -1, false))
    return () => cancelAnimation(t)
  }, [run, delay, t])
  // Up means the teammate's answer is on its way back: the pulse runs the line the other way.
  const d = useMemo(() => (wire.flow === 'up' ? roundedPath([...wire.points].reverse(), WIRE_RADIUS) : wire.d), [wire.flow, wire.points, wire.d])
  const core = useAnimatedProps(() => ({ strokeDashoffset: dash - t.value * (len + dash) }))
  const halo = useAnimatedProps(() => ({ strokeDashoffset: dash - t.value * (len + dash) }))
  const pattern = `${dash} ${len + dash * 2}`
  if (!run) return null
  return (
    <>
      <AnimatedPath d={d} stroke={wire.color} strokeWidth={9} strokeOpacity={0.28} fill="none" strokeLinecap="round" strokeDasharray={pattern} animatedProps={halo} />
      <AnimatedPath d={d} stroke={wire.color} strokeWidth={3.5} fill="none" strokeLinecap="round" strokeDasharray={pattern} animatedProps={core} />
    </>
  )
}

function Wires({ wires, width, height, run }: { wires: Wire[]; width: number; height: number; run: boolean }) {
  const colors = useColors()
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
      {wires.map((w) => {
        const color = w.state === 'failed' ? colors.danger : w.color
        return <Path key={w.key} d={w.d} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round"
          strokeOpacity={w.state === 'active' ? 0.55 : w.state === 'answered' ? 0.75 : w.state === 'failed' ? 0.9 : 0.4} />
      })}
      {wires.filter((w) => w.state === 'active').map((w, i) => <Pulse key={`${w.key}-pulse`} wire={w} run={run} delay={(i % 3) * (BEAT / 3)} />)}
    </Svg>
  )
}

/** The task's name over its tree, with how far along it is. Tap for the whole task. */
function TaskHead({ task, x, y, width }: { task: FlowTask; x: number; y: number; width: number }) {
  const s = useStyles()
  const busy = task.state === 'working'
  const pulse = useSharedValue(1)
  useEffect(() => {
    if (!busy) { cancelAnimation(pulse); pulse.value = 1; return }
    pulse.value = withRepeat(withSequence(withTiming(0.6, { duration: BEAT / 2 }), withTiming(1, { duration: BEAT / 2 })), -1, false)
    return () => cancelAnimation(pulse)
  }, [busy, pulse])
  const dot = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }] }))
  const meta = [busy && task.progress?.label ? task.progress.label : STATE_LABEL[task.state], duration(task.startedAt, task.endedAt)].filter(Boolean).join(' · ')
  return (
    <Pressable style={[s.head, { left: x, top: y, width }]} onPress={() => openDetail({ task: task.id })} accessibilityRole="button" accessibilityLabel={`${task.title}, ${meta}`}>
      <View style={s.headRow}>
        <Animated.View style={[s.taskDot, { backgroundColor: task.color }, dot]} />
        <Text style={s.headTitle} numberOfLines={1}>{task.title}</Text>
        <Text style={s.headMeta} numberOfLines={1}>{meta}</Text>
        <Icon name="chevron.right" size={11} color="#6b6b6b" />
      </View>
      <View style={s.bar}>
        <View style={[s.barFill, { backgroundColor: task.color, width: task.progress ? `${Math.max(6, (task.progress.done / Math.max(1, task.progress.total)) * 100)}%` : '100%', opacity: task.progress ? 1 : 0.3 }]} />
      </View>
    </Pressable>
  )
}

const NOW_H = 58
const footerH = (task: FlowTask) => (taskNow(task) ? NOW_H + 10 : 0) + (taskStory(task).chart ? CHART_H + 34 : 0)

/** Under a running task: the one thing happening now (or waiting for you), and a bot's chart if it drew one. */
function NowCard({ task, x, y, width, name, bot }: { task: FlowTask; x: number; y: number; width: number; name: (p: string) => string; bot: (p: string) => Bot }) {
  const s = useStyles()
  const colors = useColors()
  const now = taskNow(task)
  const story = taskStory(task)
  const you = now?.kind === 'needs-you'
  const tint = you ? colors.warn : task.color
  const icon = (now ? (you ? 'hand.raised' : now.kind === 'message' ? 'arrow.up' : actionIcon(now.kind as never) ?? 'ellipsis') : 'ellipsis') as SFSymbol
  const text = now ? (now.kind === 'message' && now.to ? `To ${name(now.to)}: ${now.text}` : now.text) : ''
  return (
    <View style={{ position: 'absolute', left: x, top: y, width, gap: 10 }}>
      {now && (
        <Pressable onPress={() => openDetail({ bot: now.node.profile, task: task.id })} style={[s.now0, { borderColor: tint + (you ? 'cc' : '55') }]} accessibilityRole="button">
          <View style={[s.nowIcon, { backgroundColor: tint + '22' }]}><Icon name={icon} size={15} color={tint} /></View>
          <View style={{ flex: 1, gap: 2 }}>
            <View style={s.nowHead}>
              <Avatar bot={bot(now.node.profile)} size={16} />
              <Text style={s.nowWho} numberOfLines={1}>{name(now.node.profile)}</Text>
              <Text style={s.nowState}>{you ? 'needs your OK' : now.live ? 'now' : 'last step'}</Text>
            </View>
            <TaggedText style={s.nowText} numberOfLines={1} size={13} text={text} />
          </View>
          {now.live && <LiveDot color={tint} />}
        </Pressable>
      )}
      {story.chart && (
        <View style={s.chartCard}>
          <CanvasChart chart={story.chart} color={task.color} width={width - 28} height={CHART_H} />
        </View>
      )}
    </View>
  )
}

function LiveDot({ color }: { color: string }) {
  const v = useSharedValue(1)
  useEffect(() => {
    v.value = withRepeat(withSequence(withTiming(0.35, { duration: BEAT / 2 }), withTiming(1, { duration: BEAT / 2 })), -1, false)
    return () => cancelAnimation(v)
  }, [v])
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 0.6 + v.value * 0.4 }] }))
  return <Animated.View style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }, style]} />
}

/** A finished task as a tile: its name, who worked on it, and what came out (or the chart a bot drew). */
function DoneTile({ task, width, bot, name }: { task: FlowTask; width: number; bot: (p: string) => Bot; name: (p: string) => string }) {
  const s = useStyles()
  const colors = useColors()
  const story = useMemo(() => taskStory(task), [task])
  const people = [...new Set(task.nodes.map((n) => n.profile))]
  const bad = task.state === 'failed' || task.state === 'stopped'
  return (
    <PressScale onPress={() => openDetail({ task: task.id })} style={[s.tile, { width }]} accessibilityRole="button"
      accessibilityLabel={`${task.title}, ${STATE_LABEL[task.state]}, ${people.map(name).join(', ')}`}>
      <View style={[s.tileStripe, { backgroundColor: task.color }]} />
      <Text style={s.tileTitle} numberOfLines={2}>{task.title}</Text>
      {story.chart ? (
        <CanvasChart chart={story.chart} color={task.color} width={width - 24} height={52} compact />
      ) : (
        <Text style={[s.tileResult, bad && { color: colors.danger }]} numberOfLines={3}>
          {bad ? STATE_LABEL[task.state] : story.result ?? `${task.steps} step${task.steps === 1 ? '' : 's'}`}
        </Text>
      )}
      <View style={s.tileFoot}>
        <View style={s.faces}>
          {people.slice(0, 4).map((p, i) => (
            <View key={p} style={[s.face, { marginLeft: i ? -7 : 0, zIndex: 10 - i }]}><Avatar bot={bot(p)} size={20} /></View>
          ))}
          {people.length > 4 && <Text style={s.tileMeta}> +{people.length - 4}</Text>}
        </View>
        <Text style={s.tileMeta}>{shortWhen(task.endedAt ?? task.startedAt)}</Text>
      </View>
    </PressScale>
  )
}

/** Finished tasks drawn at first, and how many more each tap adds. */
const DONE_FIRST = 8
const DONE_STEP = 16

export function CanvasPage({ active }: { active: boolean }) {
  const s = useStyles()
  const colors = useColors()
  const bg = canvasBg(colors)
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
  const [doneCount, setDoneCount] = useState(DONE_FIRST)

  const bottomPad = Math.max(insets.bottom, 12) + BAR_H + 24
  const visible = useMemo(() => bots.filter((b) => !b.hidden).map((b) => b.profile), [bots])
  const running = useMemo(() => tasks.filter((t) => isActive(t.state)).sort((a, b) => a.startedAt - b.startedAt), [tasks])
  const finished = useMemo(() => tasks.filter((t) => !isActive(t.state)).sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt)), [tasks])
  const layout = useMemo(() => (area ? layoutCanvas({ width: area.w, height: area.h - bottomPad, bots: visible, tasks: running, footer: footerH }) : null),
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
  const tileW = area ? (area.w - 32 - 10) / 2 : 160

  return (
    <View style={[s.screen, { backgroundColor: bg }]}>
      <View style={[s.top, { paddingTop: insets.top + 14 }]}>
        <Text style={s.title}>Canvas</Text>
        {(running.length > 0 || finished.length > 0) && (
          <View style={s.chips}>
            {running.slice(0, 4).map((t) => (
              <PressScale key={t.id} onPress={() => goTo(t)} style={[s.chip, { borderColor: t.color + '66' }]} accessibilityRole="button" accessibilityLabel={`${t.title}, ${STATE_LABEL[t.state]}`}>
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
                    {b.feedH > 0 && <NowCard task={task} x={b.x} y={b.feedY} width={b.width} name={name} bot={bot} />}
                  </View>
                )
              })}
              {layout.nodes.map((spot) => (
                <BotNode key={spot.key} spot={spot} bot={bot(spot.profile)} node={nodeOf(spot)} unread={!!unread[spot.profile]} bg={bg}
                  rings={(load[spot.profile] ?? []).map((t) => t.color)} moving={active && !still && spot.mode === 'float'} still={still} />
              ))}
              {!visible.length && <Text style={[s.empty, { color: colors.text3 }]}>Your bots will float here.</Text>}
            </View>
            {finished.length > 0 && (
              <View style={s.done} onLayout={(e) => setListY(e.nativeEvent.layout.y)}>
                <Text style={s.doneHead}>Done</Text>
                <View style={s.grid}>
                  {finished.slice(0, doneCount).map((t) => <DoneTile key={t.id} task={t} width={tileW} bot={bot} name={name} />)}
                </View>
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
  screen: { flex: 1 },
  top: { alignItems: 'center', paddingBottom: 6, gap: 10 },
  title: { color: colors.text, fontSize: 17, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6, paddingHorizontal: 14, maxHeight: 64, overflow: 'hidden' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 28, borderRadius: 14, borderWidth: 1, borderColor: colors.groupLine, backgroundColor: colors.scheme === 'dark' ? '#111' : colors.surface, maxWidth: 200 },
  chipDot: { width: 8, height: 8, borderRadius: 4 },
  chipText: { color: colors.text, fontSize: 13, fontWeight: '500', flexShrink: 1 },
  field: { flex: 1 },
  dock: { position: 'absolute', borderRadius: 22, backgroundColor: colors.subtle },
  box: { position: 'absolute', left: 0, top: 0, width: BOX, height: BOX, alignItems: 'center', justifyContent: 'center' },
  glow: { position: 'absolute', width: BASE + 18, height: BASE + 18, borderRadius: (BASE + 18) / 2 },
  press: { width: BASE + 12, height: BASE + 12, alignItems: 'center', justifyContent: 'center' },
  circle: { width: BASE, height: BASE, borderRadius: BASE / 2, alignItems: 'center', justifyContent: 'center' },
  count: { position: 'absolute', right: 6, top: 6, minWidth: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', borderWidth: 3 },
  countText: { color: '#111', fontSize: 15, fontWeight: '700' },
  badge: { position: 'absolute', right: 4, bottom: 4, width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 3 },
  dot: { position: 'absolute', left: 14, top: 10, width: 22, height: 22, borderRadius: 11, backgroundColor: '#3B8CF5', borderWidth: 4 },
  label: { position: 'absolute', left: 0, top: 0, alignItems: 'center', height: LABEL_H - 6 },
  labelPill: { alignItems: 'center', paddingHorizontal: 6, paddingBottom: 2, borderRadius: 8, maxWidth: '100%' },
  name: { color: colors.text, fontSize: 13, fontWeight: '600', maxWidth: '100%' },
  nowRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2, maxWidth: '100%' },
  now: { fontSize: 11, flexShrink: 1 },
  head: { position: 'absolute', height: HEAD_H - 6, justifyContent: 'center', gap: 8 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  taskDot: { width: 10, height: 10, borderRadius: 5 },
  headTitle: { color: colors.text, fontSize: 16, fontWeight: '700', flexShrink: 1 },
  headMeta: { color: colors.text3, fontSize: 12, marginLeft: 'auto', flexShrink: 0, maxWidth: '50%' },
  bar: { height: 3, borderRadius: 2, backgroundColor: colors.subtle, overflow: 'hidden' },
  barFill: { height: 3, borderRadius: 2 },
  now0: { height: NOW_H, borderRadius: 16, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, backgroundColor: colors.scheme === 'dark' ? '#0d0d0f' : colors.surface },
  nowIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  nowHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nowWho: { color: colors.text, fontSize: 13, fontWeight: '600', flexShrink: 1 },
  nowState: { color: colors.text4, fontSize: 11 },
  nowText: { color: colors.text2, fontSize: 13 },
  chartCard: { borderRadius: 16, padding: 14, backgroundColor: colors.scheme === 'dark' ? '#0d0d0f' : colors.surface, borderWidth: 1, borderColor: colors.scheme === 'dark' ? '#1c1c1f' : colors.groupLine },
  empty: { textAlign: 'center', marginTop: 80, fontSize: 15 },
  done: { paddingHorizontal: 16, paddingTop: 8 },
  doneHead: { color: colors.text3, fontSize: 13, fontWeight: '600', paddingBottom: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { height: 156, borderRadius: 18, padding: 12, paddingTop: 14, gap: 8, overflow: 'hidden', backgroundColor: colors.scheme === 'dark' ? '#0d0d0f' : colors.surface, borderWidth: 1, borderColor: colors.scheme === 'dark' ? '#1c1c1f' : colors.groupLine },
  tileStripe: { position: 'absolute', left: 0, right: 0, top: 0, height: 3 },
  tileTitle: { color: colors.text, fontSize: 14, fontWeight: '600', lineHeight: 18 },
  tileResult: { color: colors.text3, fontSize: 12, lineHeight: 16, flex: 1 },
  tileFoot: { flexDirection: 'row', alignItems: 'center', marginTop: 'auto' },
  faces: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  face: { borderRadius: 11, borderWidth: 1.5, borderColor: colors.scheme === 'dark' ? '#0d0d0f' : colors.surface },
  tileMeta: { color: colors.text4, fontSize: 11 },
  moreRow: { paddingVertical: 14, alignItems: 'center' },
  moreText: { color: colors.link, fontSize: 15, fontWeight: '500' },
}))
