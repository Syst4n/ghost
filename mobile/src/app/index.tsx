/**
 * Home: your bots, laid out like Grok Bot's home. Round glass buttons on top (you, new bot), the
 * pinned bot, groups that fold, and a glass search dock at the bottom that opens full-screen search.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, type GestureResponderEvent, type TextInputInstance } from 'react-native'
import Animated, { Easing, FadeIn, FadeOut, LinearTransition, ReduceMotion, ZoomIn, ZoomOut, interpolate, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { KeyboardStickyView } from 'react-native-keyboard-controller'
import { Stack, router } from 'expo-router'
import { LinearGradient } from 'expo-linear-gradient'
import { describeWhen } from '@shared/lib/routines'
import { plain, rowPreview } from '@shared/lib/chat'
import type { Bot, LibraryItem, Routine } from '@shared/types'
import { hub } from '../lib/hub'
import { Chips } from '../components/Chips'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { Avatar } from '../components/Avatar'
import { BotMenu, hideBot, pinBot } from '../components/BotMenu'
import { GroupMenu } from '../components/GroupMenu'
import { Glass, GlassCircle, GlassGroup } from '../components/Glass'
import { GlassButton } from '../components/GlassButton'
import { initials } from '../lib/initials'
import { shortWhen } from '../lib/when'
import { Icon } from '../components/Icon'
import { DocIcon } from '../components/DocIcon'
import { UsageButton } from '../components/UsageButton'
import { PressScale, crossfade } from '../components/Motion'
import { size, useColors, themedStyles } from '../theme'

// The dock: buttons pop in and out of the search pill while it slides to make room (springs, as on iOS 26).
const popIn = ZoomIn.springify().damping(29).stiffness(260).reduceMotion(ReduceMotion.System)
const popOut = ZoomOut.duration(140).reduceMotion(ReduceMotion.System)
const slide = LinearTransition.springify().damping(29).stiffness(240).reduceMotion(ReduceMotion.System)

const byOrder = (list: Bot[]) => [...list].sort((a, b) => (a.order || Infinity) - (b.order || Infinity))

/** Where a held row starts on screen, so its menu can lift out of it. */
function heldAt(e: GestureResponderEvent, done: (y: number) => void) {
  const fallback = e.nativeEvent.pageY - 40
  const target = e.currentTarget as unknown as { measureInWindow?: (cb: (x: number, y: number) => void) => void } | null
  if (target?.measureInWindow) target.measureInWindow((_x, y) => done(Number.isFinite(y) ? y : fallback))
  else done(fallback)
}

function open(profile: string) {
  haptic('selection')
  useGroove.getState().openChat(profile)
  router.push({ pathname: '/chat/[profile]', params: { profile } })
}

/**
 * Swipe a chat to the right to mark it read (or unread again), as on Grok Bot: a blue circle with a check
 * grows into a pill behind the row, and letting go past the line flips it. A vertical move keeps scrolling.
 * Swipe it to the left to uncover two round buttons, Pin (grey) and Hide (red); the row stays open until you
 * tap one, tap the row, or open another row.
 */
const MARK_AT = 84
const ACTION = 50
const OPEN_AT = -(ACTION * 2 + 10 + 20)
/**
 * Only one row stays swiped open: opening another closes the last one. Rows are kept by a stable handle, not by
 * their close function: that function is new on every render, so the old check sometimes took the row itself for
 * "another row" and closed it again right after it opened (most often after a swipe right had re-drawn it).
 */
let openRow: { current: { close: () => void } } | null = null
function SwipeToMark({ unread, pinned, onMark, onPin, onHide, onDrag, children }: {
  unread: boolean; pinned: boolean; onMark: () => void; onPin: () => void; onHide: () => void; onDrag: () => void; children: React.ReactNode
}) {
  const s = useStyles()
  const x = useSharedValue(0)
  const start = useSharedValue(0)
  const armed = useSharedValue(false)
  const dragging = useSharedValue(false)
  const [opened, setOpened] = useState(false)
  const tick = () => haptic('light')
  const velocity = useSharedValue(0)
  // Settles without overshoot: no spring wobble when a row opens, closes or flips read/unread.
  const calm = { duration: 220, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System }
  const me = useRef({ close: () => {} })
  const close = () => { x.value = withTiming(0, calm); setOpened(false) }
  me.current.close = close
  const didOpen = () => {
    if (openRow && openRow !== me) openRow.current.close()
    openRow = me
    setOpened(true)
  }
  const didClose = () => { if (openRow === me) openRow = null; setOpened(false) }
  const pan = usePanGesture({
    activeOffsetX: [-18, 18],
    failOffsetY: [-10, 10],
    onActivate: () => {
      'worklet'
      start.value = x.value
    },
    onUpdate: (e) => {
      'worklet'
      const t = start.value + e.translationX
      velocity.value = e.velocityX
      if (!dragging.value) {
        dragging.value = true
        scheduleOnRN(onDrag)
      }
      if (t < 0) {
        // to the left: the buttons come out, with a little give past them
        x.value = t > OPEN_AT ? t : OPEN_AT + (t - OPEN_AT) * 0.15
        armed.value = false
        return
      }
      x.value = t < MARK_AT * 2 ? t : MARK_AT * 2 + (t - MARK_AT * 2) * 0.15
      const over = t >= MARK_AT && start.value === 0
      if (over !== armed.value) {
        armed.value = over
        if (over) scheduleOnRN(tick)
      }
    },
    onFinalize: () => {
      'worklet'
      if (armed.value) scheduleOnRN(onMark)
      if (dragging.value) scheduleOnRN(onDrag)
      // Stays open past a third of the way, or after a quick flick left; a flick right closes it.
      const open = x.value < 0 && (x.value < OPEN_AT / 3 || velocity.value < -350) && velocity.value < 350
      armed.value = false
      dragging.value = false
      velocity.value = 0
      x.value = withTiming(open ? OPEN_AT : 0, calm)
      scheduleOnRN(open ? didOpen : didClose)
    },
  })
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }))
  // The pill sits in the gap the row leaves: a circle first, then it stretches with the finger.
  const pill = useAnimatedStyle(() => ({
    width: Math.max(0, x.value - 24),
    opacity: interpolate(x.value, [10, 40], [0, 1], 'clamp'),
    transform: [{ scale: interpolate(x.value, [10, MARK_AT], [0.6, 1], 'clamp') }],
  }))
  const actions = useAnimatedStyle(() => ({
    opacity: interpolate(x.value, [-20, OPEN_AT * 0.7], [0, 1], 'clamp'),
    transform: [{ scale: interpolate(x.value, [-20, OPEN_AT], [0.6, 1], 'clamp') }],
  }))
  const act = (fn: () => void) => { haptic('selection'); close(); didClose(); fn() }
  return (
    <GestureDetector gesture={pan}>
      <View>
        <Animated.View style={[s.markPill, pill]} pointerEvents="none">
          <Icon name={unread ? 'checkmark.circle.fill' : 'envelope.badge.fill'} size={22} color="#fff" />
        </Animated.View>
        <Animated.View style={[s.actions, actions]} pointerEvents={opened ? 'box-none' : 'none'}>
          <PressScale onPress={() => act(onPin)} scaleTo={0.9} style={[s.action, s.actionPin]} accessibilityRole="button" accessibilityLabel={pinned ? 'Unpin' : 'Pin'}>
            <Icon name={pinned ? 'pin.slash' : 'pin'} size={20} color="#fff" />
          </PressScale>
          <PressScale onPress={() => act(onHide)} scaleTo={0.9} style={[s.action, s.actionHide]} accessibilityRole="button" accessibilityLabel="Hide">
            <Icon name="eye.slash" size={20} color="#fff" />
          </PressScale>
        </Animated.View>
        <Animated.View style={slide}>
          {children}
          {/* While the buttons show, a tap on the row only closes it. */}
          {opened && <Pressable style={StyleSheet.absoluteFill} onPress={() => { close(); didClose() }} accessibilityLabel="Close actions" />}
        </Animated.View>
      </View>
    </GestureDetector>
  )
}

function Row({ bot }: { bot: Bot }) {
  const s = useStyles()
  const unread = useGroove((s) => s.unread[bot.profile])
  const chat = useGroove((s) => s.chats[bot.profile])
  const busy = chat?.status === 'thinking' || chat?.status === 'streaming' || chat?.status === 'sending'
  const latest = useMemo(() => rowPreview(chat, bot), [chat, bot])
  const lastActive = latest.ts ?? bot.lastActive
  // A swipe must never also open the chat (the web preview fires a press on mouse-up).
  const swiped = useRef(0)
  const [held, setHeld] = useState<number | null>(null)
  // Reads the state now, not when the row was drawn: the swipe keeps its first callback, so a second swipe
  // right used to mark it unread again instead of read.
  const mark = () => {
    haptic('success')
    const st = useGroove.getState()
    if (st.unread[bot.profile]) st.markRead(bot.profile)
    else st.markUnread(bot.profile)
  }
  return (
    <SwipeToMark unread={!!unread} pinned={!!bot.featured} onMark={mark} onPin={() => pinBot(bot)} onHide={() => hideBot(bot)}
      onDrag={() => { swiped.current = Date.now() }}>
    <PressScale onPress={() => Date.now() - swiped.current > 400 && open(bot.profile)} style={s.row}
      onLongPress={(e) => { if (Date.now() - swiped.current > 400) { haptic('hold'); heldAt(e, setHeld) } }} delayLongPress={380} accessibilityRole="button" accessibilityLabel={bot.name}
      accessibilityActions={[{ name: 'mark', label: unread ? 'Mark as read' : 'Mark as unread' }]} onAccessibilityAction={mark}>
      <Avatar bot={bot} size={52} />
      <View style={s.rowBody}>
        <View style={s.rowTop}>
          <Text style={s.rowName} numberOfLines={1}>{bot.name}</Text>
          {lastActive ? <Text style={[s.rowTime, unread && s.rowTimeUnread]}>{shortWhen(lastActive)}</Text> : null}
        </View>
        <View style={s.rowBottom}>
          <Text style={[s.rowPreview, unread && s.rowPreviewUnread]} numberOfLines={1}>{busy ? 'Working…' : latest.text ?? bot.role}</Text>
          {unread && <View style={s.dot} />}
        </View>
      </View>
    </PressScale>
    {held !== null && <BotMenu bot={bot} at={held} onClose={() => setHeld(null)} />}
    </SwipeToMark>
  )
}

function Section({ name, bots, real, order }: { name: string; bots: Bot[]; real: boolean; order: string[] }) {
  const colors = useColors()
  const s = useStyles()
  const [shown, setShown] = useState(true)
  const [held, setHeld] = useState<number | null>(null)
  return (
    <Animated.View layout={LinearTransition.duration(210).reduceMotion(ReduceMotion.System)}>
      {/* Hold a group's name to move it up or down, rename it or delete it (Unassigned is not a real group). */}
      <Pressable onPress={() => { haptic('selection'); setShown(!shown) }} style={s.sectionHead} hitSlop={6} accessibilityRole="button" accessibilityState={{ expanded: shown }}
        onLongPress={real ? (e) => { haptic('hold'); heldAt(e, setHeld) } : undefined} delayLongPress={380}
        accessibilityActions={real ? [{ name: 'longpress', label: 'Group actions' }] : undefined}
        onAccessibilityAction={() => setHeld(200)}>
        <Text style={s.sectionName}>{name}</Text>
        {bots.length > 0 && <Text style={s.sectionCount}>{bots.length}</Text>}
        <Icon name={shown ? 'chevron.down' : 'chevron.right'} size={12} color={colors.text4} />
      </Pressable>
      {shown && bots.map((b) => (
        <Animated.View key={b.profile} entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.System)}>
          <Row bot={b} />
        </Animated.View>
      ))}
      {held !== null && <GroupMenu name={name} count={bots.length} shown={order} at={held} onClose={() => setHeld(null)} />}
    </Animated.View>
  )
}

type Filter = 'all' | 'messages' | 'bots' | 'files' | 'routines'
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'messages', label: 'Messages' }, { id: 'bots', label: 'Bots' },
  { id: 'files', label: 'Files' }, { id: 'routines', label: 'Routines' },
]

type FileHit = LibraryItem & { bot: Bot; size?: number }
type RoutineHit = Routine & { bot: Bot }

/** Files and routines live on the PC per bot; fetch them for every bot when their chip is picked. */
function useRemote(filter: Filter) {
  const bots = useGroove((s) => s.bots)
  const [files, setFiles] = useState<FileHit[] | null>(null)
  const [routines, setRoutines] = useState<RoutineHit[] | null>(null)
  useEffect(() => {
    if (filter !== 'files' && filter !== 'routines') return
    let gone = false
    const visible = bots.filter((b) => !b.hidden)
    const q = (b: Bot) => encodeURIComponent(b.profile)
    if (filter === 'files') {
      void Promise.all(visible.map((b) => useGroove.getState().loadLibrary(b.profile)
        .then((items) => items.map((it) => ({ ...it, bot: b }))).catch(() => [] as FileHit[])))
        .then((rows) => { if (!gone) setFiles(rows.flat().sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0))) })
    } else {
      void Promise.all(visible.map((b) => hub.rest<{ routines?: Routine[] }>(`/api/routines?profile=${q(b)}`)
        .then((d) => (d.routines ?? []).map((r) => ({ ...r, bot: b }))).catch(() => [] as RoutineHit[])))
        .then((rows) => { if (!gone) setRoutines(rows.flat()) })
    }
    return () => { gone = true }
  }, [filter, bots])
  const toggle = (r: RoutineHit, enabled: boolean) => {
    setRoutines((list) => list?.map((x) => x.id === r.id && x.bot.profile === r.bot.profile ? { ...x, enabled } : x) ?? null)
    void hub.rest('/api/routines/toggle', { profile: r.bot.profile, id: r.id, enabled }).catch(() => {})
  }
  return { files, routines, toggle }
}

const sizeLabel = (n?: number) => !n ? '' : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`

type Hit = { kind: 'bot'; bot: Bot } | { kind: 'message'; bot: Bot; id: string; text: string; mine: boolean }

function useSearch(query: string, filter: Filter): Hit[] {
  const bots = useGroove((s) => s.bots)
  const chats = useGroove((s) => s.chats)
  return useMemo(() => {
    const q = query.trim().toLowerCase()
    const visible = bots.filter((b) => !b.hidden)
    const out: Hit[] = []
    if (filter === 'files' || filter === 'routines') return out
    if (filter !== 'messages') {
      for (const bot of visible) if (!q || `${bot.name} ${bot.role}`.toLowerCase().includes(q)) out.push({ kind: 'bot', bot })
    }
    if (filter !== 'bots' && q) {
      for (const bot of visible) {
        const items = chats[bot.profile]?.items ?? []
        for (let i = items.length - 1; i >= 0 && out.length < 60; i--) {
          const it = items[i]!
          if ((it.kind === 'user' || it.kind === 'assistant' || it.kind === 'incoming') && it.text.toLowerCase().includes(q)) {
            out.push({ kind: 'message', bot, id: it.id, text: plain(it.text), mine: it.kind === 'user' })
          }
        }
      }
    }
    return out
  }, [bots, chats, query, filter])
}

/** A message snippet that starts near the match, so the matched words are visible on one line. */
function around(text: string, q: string) {
  const at = text.toLowerCase().indexOf(q.trim().toLowerCase())
  return at > 40 ? `…${text.slice(at - 30)}` : text
}

function SearchResults({ query, filter, onFilter }: { query: string; filter: Filter; onFilter: (f: Filter) => void }) {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const hits = useSearch(query, filter)
  const remote = useRemote(filter)
  const q = query.trim().toLowerCase()
  const files = filter !== 'files' ? undefined : remote.files?.filter((f) => !q || `${f.name} ${f.bot.name}`.toLowerCase().includes(q))
  const routines = filter !== 'routines' ? undefined : remote.routines?.filter((r) => !q || `${r.name} ${r.schedule} ${r.bot.name}`.toLowerCase().includes(q))
  const loading = (filter === 'files' && !remote.files) || (filter === 'routines' && !remote.routines)
  const list = filter === 'files' ? files : filter === 'routines' ? routines : null
  return (
    <View style={StyleSheet.absoluteFill}>
      <Chips items={FILTERS} value={filter} onChange={onFilter} style={{ marginTop: insets.top + 8 }} />
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: 140 }}>
        {loading && <ActivityIndicator style={{ marginTop: 40 }} color={colors.text3} />}
        {files?.map((f) => (
          <PressScale key={`f${f.bot.profile}${f.id}`} onPress={() => open(f.bot.profile)} style={s.hit} accessibilityRole="button" accessibilityLabel={f.name}>
            {f.mime.startsWith('image/')
              ? <View style={s.fileIcon}><Icon name="photo" size={20} color={colors.text2} /></View>
              : <View style={[s.fileIcon, { backgroundColor: 'transparent' }]}><DocIcon name={f.name} mime={f.mime} size={34} /></View>}
            <View style={{ flex: 1 }}>
              <Text style={s.hitName} numberOfLines={1}>{f.name}</Text>
              <Text style={s.hitText} numberOfLines={1}>{[f.source === 'sent' ? `You to ${f.bot.name}` : f.bot.name, sizeLabel(f.size), f.ts ? shortWhen(f.ts) : ''].filter(Boolean).join(' · ')}</Text>
            </View>
          </PressScale>
        ))}
        {routines?.map((r) => (
          <View key={`r${r.bot.profile}${r.id}`} style={s.hit}>
            <Avatar bot={r.bot} size={40} />
            <View style={{ flex: 1 }}>
              <Text style={s.hitName} numberOfLines={1}>{r.name}</Text>
              <Text style={s.hitText} numberOfLines={1}>{describeWhen(r.schedule)} · {r.bot.name}</Text>
            </View>
            <Switch value={r.enabled} onValueChange={(v) => { haptic('selection'); remote.toggle(r, v) }} />
          </View>
        ))}
        {list && !list.length && <Text style={s.empty}>{q ? `Nothing found for “${query.trim()}”.` : filter === 'files' ? 'No files sent to your bots yet.' : 'No routines yet. Ask a bot to remind you of something.'}</Text>}
        {hits.map((h) => h.kind === 'bot' ? (
          <PressScale key={`b${h.bot.profile}`} onPress={() => open(h.bot.profile)} style={s.hit} accessibilityRole="button" accessibilityLabel={h.bot.name}>
            <Avatar bot={h.bot} size={52} />
            <Text style={s.hitName} numberOfLines={1}>{h.bot.name}</Text>
            <Text style={s.hitKind}>Bot</Text>
          </PressScale>
        ) : (
          <PressScale key={`m${h.id}`} onPress={() => open(h.bot.profile)} style={s.hit}>
            <Avatar bot={h.bot} size={40} />
            <View style={{ flex: 1 }}>
              <Text style={s.hitName} numberOfLines={1}>{h.mine ? `You to ${h.bot.name}` : h.bot.name}</Text>
              <Text style={s.hitText} numberOfLines={2}>{around(h.text, query)}</Text>
            </View>
          </PressScale>
        ))}
        {!list && !loading && !hits.length && <Text style={s.empty}>{query.trim() ? `Nothing found for “${query.trim()}”.` : 'Type to search your messages.'}</Text>}
      </ScrollView>
    </View>
  )
}

export default function Home() {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const bots = useGroove((s) => s.bots)
  const sections = useGroove((s) => s.sections)
  const conn = useGroove((s) => s.conn)
  const userName = useGroove((s) => s.userName)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [tallest, setTallest] = useState(0)
  useEffect(() => setTallest(0), [bots.length, sections])
  const field = useRef<TextInputInstance>(null)
  const fade = useSharedValue(0)
  const homeStyle = useAnimatedStyle(() => ({ opacity: 1 - fade.value }))
  const searchStyle = useAnimatedStyle(() => ({ opacity: fade.value }))

  const openSearch = () => {
    haptic('selection')
    setSearching(true)
    fade.value = withTiming(1, crossfade)
    // Focus inside the tap so the keyboard rises with the field.
    field.current?.focus()
  }
  const closeSearch = () => {
    field.current?.blur()
    fade.value = withTiming(0, crossfade)
    setSearching(false)
    setQuery('')
    setFilter('all')
  }

  const [heldFeatured, setHeldFeatured] = useState<{ profile: string; at: number } | null>(null)
  const { pinned, groups } = useMemo(() => {
    const visible = bots.filter((b) => !b.hidden)
    // Several bots can be pinned; they sit side by side at the top, in their saved order.
    const pinned = byOrder(visible.filter((b) => b.featured))
    const rest = visible.filter((b) => !b.featured)
    const known = new Set(sections)
    const groups = sections.map((name) => ({ name, bots: byOrder(rest.filter((b) => b.section === name)) })).filter((g) => g.bots.length)
    const loose = rest.filter((b) => !b.section || !known.has(b.section))
    if (loose.length) groups.push({ name: sections.length ? 'Unassigned' : 'Bots', bots: byOrder(loose) })
    return { pinned, groups }
  }, [bots, sections])

  return (
    <View style={s.screen}>
      <Stack.Screen options={{ headerShown: false }} />

      <Animated.View style={[StyleSheet.absoluteFill, homeStyle]} pointerEvents={searching ? 'none' : 'auto'}>
        {/* Collapsing a group never shrinks the list: it keeps the tallest height it reached, so the rows
            above stay where they are instead of the page dropping down (most visible with the bottom group). */}
        <ScrollView contentContainerStyle={{ paddingTop: insets.top + 70, paddingBottom: insets.bottom + 110, minHeight: tallest || undefined }}
          onContentSizeChange={(_w, h) => { if (h > tallest) setTallest(h) }} showsVerticalScrollIndicator={false}>
          {conn === 'demo' && (
            <PressScale onPress={() => router.push('/settings')} style={s.banner}>
              <Icon name="desktopcomputer" size={15} color={colors.text2} />
              <Text style={s.bannerText}>Demo data. Tap to pair with the Ghost Hub on your PC.</Text>
            </PressScale>
          )}
          {(conn === 'closed' || conn === 'unauthorized') && (
            <View style={s.banner}>
              <Icon name="wifi.slash" size={15} color={colors.warn} />
              <Text style={s.bannerText}>{conn === 'closed' ? 'Reconnecting to your PC…' : 'This phone is no longer paired. Pair again in Settings.'}</Text>
            </View>
          )}
          {pinned.length > 0 && (
            <View style={s.pinned}>
              {pinned.map((b) => {
                const big = pinned.length === 1 ? 100 : pinned.length <= 3 ? 76 : 60
                return (
                  <PressScale key={b.profile} onPress={() => open(b.profile)} delayLongPress={380} style={s.featured} scaleTo={0.95}
                    onLongPress={(e) => { haptic('hold'); heldAt(e, (at) => setHeldFeatured({ profile: b.profile, at })) }}
                    accessibilityRole="button" accessibilityLabel={b.name}>
                    <View>
                      <Avatar bot={b} size={big} />
                      <View style={[s.star, big < 100 && s.starSmall]}><Icon name="star.fill" size={big < 100 ? 10 : 12} color="#fff" /></View>
                    </View>
                    <Text style={[s.featuredName, { maxWidth: big + 24 }]} numberOfLines={1}>{b.name}</Text>
                  </PressScale>
                )
              })}
            </View>
          )}
          {heldFeatured && (() => {
            const b = pinned.find((p) => p.profile === heldFeatured.profile)
            return b ? <BotMenu bot={b} at={heldFeatured.at} onClose={() => setHeldFeatured(null)} /> : null
          })()}
          {groups.map((g) => <Section key={g.name} name={g.name} bots={g.bots} real={sections.includes(g.name)} order={groups.map((x) => x.name).filter((x) => sections.includes(x))} />)}
          {!bots.length && conn !== 'connecting' && <Text style={s.empty}>No bots yet. Tap + to make one.</Text>}
        </ScrollView>
        {/* The round buttons float over the list, as on Grok Bot; rows fade out under them. */}
        <LinearGradient colors={[colors.bg, colors.bg + '00']} style={[s.fadeTop, { height: insets.top + 64 }]} pointerEvents="none" />
        <View style={[s.topBar, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
          <GlassButton text={initials(userName || 'Me')} label="Settings" onPress={() => router.push('/settings')} />
          <GlassButton icon="plus" label="New bot" onPress={() => router.push('/new-bot')} />
        </View>
      </Animated.View>

      <Animated.View style={[StyleSheet.absoluteFill, searchStyle]} pointerEvents={searching ? 'auto' : 'none'}>
        {searching && <SearchResults query={query} filter={filter} onFilter={setFilter} />}
      </Animated.View>

      <LinearGradient colors={[colors.bg + '00', colors.bg + 'f0', colors.bg]} locations={[0, 0.45, 1]} style={[s.fadeBottom, { height: insets.bottom + 118 }]} pointerEvents="none" />
      <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom - 6 }} style={s.dockWrap}>
        <GlassGroup style={[s.dock, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          {!searching && <UsageButton />}
          {!searching && (
            <Animated.View entering={popIn} exiting={popOut}>
              <GlassCircle icon="square.grid.2x2" label="Connectors & Plugins" onPress={() => router.push('/connect-apps')} />
            </Animated.View>
          )}
          <Animated.View style={{ flex: 1 }} layout={slide}>
            <Pressable onPress={searching ? undefined : openSearch} accessibilityRole="search" accessibilityLabel="Search">
              <Glass style={s.searchPill} interactive>
                <Icon name="magnifyingglass" size={17} color={colors.text2} />
                <TextInput
                  ref={field}
                  style={s.searchInput}
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search"
                  placeholderTextColor={colors.text3}
                  keyboardAppearance={colors.scheme}
                  returnKeyType="search"
                  autoCorrect={false}
                  onFocus={() => { if (!searching) openSearch() }}
                  pointerEvents={searching ? 'auto' : 'none'}
                />
                {searching && query.length > 0 && (
                  <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="Clear search">
                    <Icon name="xmark.circle.fill" size={17} color={colors.text3} />
                  </Pressable>
                )}
              </Glass>
            </Pressable>
          </Animated.View>
          {searching && (
            <Animated.View entering={popIn} exiting={popOut}>
              <GlassCircle icon="xmark" label="Close search" onPress={closeSearch} />
            </Animated.View>
          )}
        </GlassGroup>
      </KeyboardStickyView>
    </View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: size.edge, paddingBottom: 8 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginBottom: 8, padding: 12, borderRadius: 16, backgroundColor: colors.surface },
  bannerText: { color: colors.text2, fontSize: 14, flex: 1 },
  pinned: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 22, paddingHorizontal: 16 },
  featured: { alignItems: 'center', paddingTop: 8, paddingBottom: 18, gap: 10, alignSelf: 'center' },
  starSmall: { width: 24, height: 24, borderRadius: 12, borderWidth: 2.5 },
  star: { position: 'absolute', right: -2, bottom: 2, width: 28, height: 28, borderRadius: 14, backgroundColor: '#F5A524', borderWidth: 3, borderColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  featuredName: { color: colors.text, fontSize: 14, fontWeight: '500' },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingTop: 22, paddingBottom: 8 },
  sectionName: { color: colors.text3, fontSize: 14, flex: 1 },
  sectionCount: { color: colors.text4, fontSize: 14, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 11, minHeight: 78, backgroundColor: colors.bg },
  actions: { position: 'absolute', right: 16, top: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  action: { width: ACTION, height: ACTION, borderRadius: ACTION / 2, alignItems: 'center', justifyContent: 'center' },
  actionPin: { backgroundColor: '#48484a' },
  actionHide: { backgroundColor: '#f0605d' },
  markPill: { position: 'absolute', left: 12, top: 12, bottom: 12, minWidth: 0, borderRadius: 40, backgroundColor: colors.actionBlue, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  rowBody: { flex: 1, gap: 4 },
  rowTop: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  rowName: { color: colors.text, fontSize: 16, fontWeight: '500', flex: 1 },
  rowTime: { color: colors.text4, fontSize: 12 },
  rowTimeUnread: { color: colors.text },
  rowBottom: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowPreview: { color: colors.text3, fontSize: 14, flex: 1 },
  rowPreviewUnread: { color: colors.text },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#3B8CF5' },
  empty: { color: colors.text3, textAlign: 'center', marginTop: 60, fontSize: 15, paddingHorizontal: 32 },
  dockWrap: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  fadeTop: { position: 'absolute', top: 0, left: 0, right: 0 },
  fadeBottom: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  dock: { flexDirection: 'row', alignItems: 'center', gap: size.gap, paddingHorizontal: size.edge, paddingTop: 8 },
  searchPill: { flexDirection: 'row', alignItems: 'center', gap: 10, height: size.dock, borderRadius: size.dock / 2, paddingHorizontal: 18 },
  searchInput: { flex: 1, color: colors.text, fontSize: 16, height: size.dock },
  fileIcon: { width: 40, height: 40, borderRadius: 10, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
  hit: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 10, minHeight: 72 },
  hitName: { color: colors.text, fontSize: 16, flexShrink: 1, flex: 1 },
  hitKind: { color: colors.text4, fontSize: 14 },
  hitText: { color: colors.text3, fontSize: 14, marginTop: 2 },
}))
