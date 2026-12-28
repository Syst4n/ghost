/**
 * The main screen: Threads, Bots and Routines side by side over the dock (see Main at the bottom). The app opens on
 * Threads (KHA-79, Owner 9 Dec 2026); the main bot's chat is reached through Bots like any other bot's.
 * Bots is your bots, laid out like Grok Bot's home: round glass buttons on top (you, new bot), the pinned bot
 * and groups that fold. A bot's chat and Search open over the pages, with the dock still below them.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import Animated, { cancelAnimation, interpolate, useAnimatedReaction, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'
import { softIn, softMove, softOut, pageSpring } from '../lib/soft'
import { GestureDetector, usePanGesture, type PanGestureActiveEvent } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Stack, router } from 'expo-router'
import { LinearGradient } from 'expo-linear-gradient'
import { homeBot } from '@shared/lib/home'
import { ChatView } from './chat/[profile]'
import { ThreadsPage } from '../components/ThreadsPage'
import { startThreadTasks, useFromTasks } from '../lib/threadTasks'
import { ThreadsDrawer, drawerSpring, drawerTarget, drawerWidth } from '../components/ThreadsDrawer'
import { needsYouCount } from '@shared/lib/tasks'
import { PageSwipe, usePageSwipe } from '../lib/pageSwipe'
import { Glass } from '../components/Glass'
import { rowPreview } from '@shared/lib/chat'
import type { Bot } from '@shared/types'
import { setMainOpener } from '../lib/mainScreen'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { whenIdle } from '../lib/idle'
import { screenShown } from '../lib/perfLog'
import { heldAt } from '../lib/heldAt'
import { useSteady } from '../lib/steady'
import { layerMove, type Layer } from '../lib/layerMove'
import { SwipeRow } from '../components/SwipeRow'
import { FlightX, flightRect, useFlight, type FaceRef, type Rect } from '../lib/flight'
import { Flyer } from '../components/Flyer'
import { AnimatedAvatar, useShownMode } from '../components/WorkGlyph'
import { PageShown } from '../lib/awake'
import { MODE_WORD, workMode } from '@shared/lib/workMode'
import { BotMenu, hideBot, pinBot } from '../components/BotMenu'
import { GroupMenu, addGroup } from '../components/GroupMenu'
import { GlassButton } from '../components/GlassButton'
import { initials } from '../lib/initials'
import { shortWhen } from '../lib/when'
import { useDayTick } from '../lib/dayTick'
import { Icon } from '../components/Icon'
import { PressScale } from '../components/Motion'
import { BAR_H, DOCK_GAP, DockBackdrop, TabBar, dockPad, dockTop } from '../components/TabBar'
import { UsageMeter } from '../components/UsageMeter'
import { SearchPage } from '../components/SearchPage'
import { PullHint, usePullToSearch } from '../components/PullSearch'
import { RoutinesPage } from '../components/RoutinesPage'
import { useRoutineReads, useRoutines } from '../lib/routinesLive'
import { failedCount } from '@shared/lib/routinesPage'
import { useHubDown } from '../lib/hubDown'
import { size, useColors, themedStyles } from '../theme'

/** Starts a glide once the new page is on the screen. Drawing a page takes longer than a frame and used to eat the
 *  whole glide, so the page just appeared (KHA-159). */
const afterDrawing = (glide: () => void) => requestAnimationFrame(() => requestAnimationFrame(glide))
/** The longest (ms) a tapped chat may take to draw before it slides in anyway. */
const CHAT_WAIT = 200
/** How far the main screen gives way when the thread list comes in. */
const ASIDE = 28


const byOrder = (list: Bot[]) => [...list].sort((a, b) => (a.order || Infinity) - (b.order || Infinity))

/** Set by the main screen: opens a chat over the pages, with the dock below it. */
let openOver: ((profile: string, from?: Rect) => void) | null = null
function open(profile: string, from?: Rect) {
  haptic('selection')
  useGroove.getState().openChat(profile)
  if (openOver) openOver(profile, from)
  else router.push({ pathname: '/chat/[profile]', params: { profile } })
}

// A row draws again only when its own bot, chat or unread mark changes, not whenever the list around it does.
const Row = memo(function Row({ bot }: { bot: Bot }) {
  useDayTick()
  const s = useStyles()
  const unread = useGroove((s) => s.unread[bot.profile])
  const chat = useGroove((s) => s.chats[bot.profile])
  // What the bot is doing shows as motion on its avatar, with one soft word (KHA-120).
  const mode = useShownMode(workMode(chat))
  const latest = useMemo(() => rowPreview(chat, bot), [chat, bot])
  const lastActive = latest.ts ?? bot.lastActive
  // A swipe must never also open the chat (the web preview fires a press on mouse-up).
  const swiped = useRef(0)
  const [held, setHeld] = useState<number | null>(null)
  const face: FaceRef = useRef(null)
  // Reads the state now, not when the row was drawn: the swipe keeps its first callback, so a second swipe
  // right used to mark it unread again instead of read.
  const mark = () => {
    haptic('success')
    const st = useGroove.getState()
    if (st.unread[bot.profile]) st.markRead(bot.profile)
    else st.markUnread(bot.profile)
  }
  return (
    <SwipeRow pill={{ icon: unread ? 'checkmark.circle.fill' : 'envelope.badge.fill', onPress: mark }} onDrag={() => { swiped.current = Date.now() }}
      actions={[{ label: bot.featured ? 'Unpin' : 'Pin', icon: bot.featured ? 'pin.slash' : 'pin', color: '#48484a', onPress: () => pinBot(bot) },
        { label: 'Hide', icon: 'eye.slash', color: '#f0605d', onPress: () => hideBot(bot) }]}>
    <PressScale onPress={() => { if (Date.now() - swiped.current > 400) flightRect(face, (r) => open(bot.profile, r)) }} style={s.row}
      onLongPress={(e) => { if (Date.now() - swiped.current > 400) { haptic('hold'); heldAt(e, setHeld) } }} delayLongPress={380} accessibilityRole="button" accessibilityLabel={bot.name}
      accessibilityActions={[{ name: 'mark', label: unread ? 'Mark as read' : 'Mark as unread' }]} onAccessibilityAction={mark}>
      <Grounded profile={bot.profile} viewRef={face}><AnimatedAvatar bot={bot} size={52} mode={mode} /></Grounded>
      <View style={s.rowBody}>
        <View style={s.rowTop}>
          <Text style={s.rowName} numberOfLines={1}>{bot.name}</Text>
          {lastActive ? <Text style={[s.rowTime, unread && s.rowTimeUnread]}>{shortWhen(lastActive)}</Text> : null}
        </View>
        <View style={s.rowBottom}>
          <Text style={[s.rowPreview, unread && s.rowPreviewUnread]} numberOfLines={1}>{mode ? MODE_WORD[mode] : latest.text ?? bot.role}</Text>
          {unread && <View style={s.dot} />}
        </View>
      </View>
    </PressScale>
    {held !== null && <BotMenu bot={bot} at={held} onClose={() => setHeld(null)} />}
    </SwipeRow>
  )
})

function Section({ name, bots, real, order }: { name: string; bots: Bot[]; real: boolean; order: string[] }) {
  const colors = useColors()
  const s = useStyles()
  const [shown, setShown] = useState(true)
  const [held, setHeld] = useState<number | null>(null)
  return (
    <Animated.View layout={softMove}>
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
        <Animated.View key={b.profile} entering={softIn} exiting={softOut}>
          <Row bot={b} />
        </Animated.View>
      ))}
      {held !== null && <GroupMenu name={name} count={bots.length} shown={order} at={held} onClose={() => setHeld(null)} />}
    </Animated.View>
  )
}


/** Home: the bot list, unchanged, with the round Settings and New bot buttons floating over it. */
const BotsPage = memo(function BotsPage({ search }: { search: () => void }) {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const bots = useGroove((s) => s.bots)
  const sections = useGroove((s) => s.sections)
  const conn = useGroove((s) => s.conn)
  const rosterError = useGroove((s) => s.rosterError)
  const rosterLoaded = useGroove((s) => s.rosterLoaded)
  const hubDown = useHubDown()
  const userName = useGroove((s) => s.userName)
  const [tallest, setTallest] = useState(0)
  useEffect(() => setTallest(0), [bots.length, sections])

  const [heldFeatured, setHeldFeatured] = useState<{ profile: string; at: number } | null>(null)
  const { pull, scroll } = usePullToSearch(search)
  // Scrolling right after Back: the picture goes to its row at once, it hung still while the list moved under it.
  const land = useFlight((st) => st.land)
  const { pinned, groups } = useMemo(() => {
    const visible = bots.filter((b) => !b.hidden)
    // Several bots can be pinned; they sit side by side at the top, in their saved order.
    const pinned = byOrder(visible.filter((b) => b.featured))
    const rest = visible.filter((b) => !b.featured)
    const known = new Set(sections)
    const groups = sections.map((name) => ({ name, bots: byOrder(rest.filter((b) => b.section === name)) }))
    const loose = rest.filter((b) => !b.section || !known.has(b.section))
    if (loose.length) groups.push({ name: sections.length ? 'Unassigned' : 'Bots', bots: byOrder(loose) })
    return { pinned, groups }
  }, [bots, sections])

  return (
    <View style={s.screen}>
      <View style={StyleSheet.absoluteFill}>
        {/* Collapsing a group never shrinks the list: it keeps the tallest height it reached, so the rows
            above stay where they are instead of the page dropping down (most visible with the bottom group). */}
        <ScrollView contentContainerStyle={{ paddingTop: insets.top + 70, paddingBottom: Math.max(insets.bottom, 12) + BAR_H + 40, minHeight: tallest || undefined }}
          onContentSizeChange={(_w, h) => { if (h > tallest) setTallest(h) }} showsVerticalScrollIndicator={false}
          onScrollBeginDrag={land} {...scroll}>
          {conn === 'demo' && (
            <PressScale onPress={() => router.push('/settings')} style={s.banner}>
              <Icon name="desktopcomputer" size={15} color={colors.text2} />
              <Text style={s.bannerText}>Demo data. Tap to pair with the Ghost Hub on your PC.</Text>
            </PressScale>
          )}
          {(hubDown || conn === 'unauthorized') && (
            <View style={s.banner}>
              <Icon name="wifi.slash" size={15} color={colors.warn} />
              <Text style={s.bannerText}>{conn === 'unauthorized' ? 'This phone is no longer paired. Pair again in Settings.' : 'Can’t reach your PC. Check that it’s on and Tailscale is connected.'}</Text>
            </View>
          )}
          {pinned.length > 0 && (
            <View style={s.pinned}>
              {pinned.map((b) => {
                const big = pinned.length === 1 ? 100 : pinned.length <= 3 ? 76 : 60
                return (
                  <PinnedBot key={b.profile} bot={b} size={big} delayLongPress={380} style={s.featured} scaleTo={0.95}
                    onLongPress={(e) => { haptic('hold'); heldAt(e, (at) => setHeldFeatured({ profile: b.profile, at })) }}
                    accessibilityRole="button" accessibilityLabel={b.name} />
                )
              })}
            </View>
          )}
          {heldFeatured && (() => {
            const b = pinned.find((p) => p.profile === heldFeatured.profile)
            return b ? <BotMenu bot={b} at={heldFeatured.at} onClose={() => setHeldFeatured(null)} /> : null
          })()}
          {groups.map((g) => <Section key={g.name} name={g.name} bots={g.bots} real={sections.includes(g.name)} order={groups.map((x) => x.name).filter((x) => sections.includes(x))} />)}
          {bots.length > 0 && (
            <Pressable onPress={() => { haptic('selection'); addGroup() }} style={({ pressed }) => [s.addGroup, pressed && { opacity: 0.6 }]} hitSlop={6} accessibilityRole="button">
              <Icon name="folder.badge.plus" size={16} color={colors.text3} />
              <Text style={s.addGroupText}>Add group</Text>
            </Pressable>
          )}
          {!bots.length && <Text style={s.empty}>{rosterLoaded ? 'No bots yet. Tap + to make one.' : conn === 'closed' || rosterError ? 'Your computer isn’t answering. Trying again…' : 'Loading your bots…'}</Text>}
        </ScrollView>
        {/* The round buttons float over the list, as on Grok Bot; rows fade out under them. */}
        <LinearGradient colors={[colors.bg, colors.bg + '00']} style={[s.fadeTop, { height: insets.top + 64 }]} pointerEvents="none" />
        <PullHint pull={pull} top={insets.top + 62} />
        <View style={[s.topBar, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
          <GlassButton text={initials(userName || 'Me')} label="Settings" onPress={() => router.push('/settings')} />
          <UsageMeter />
          <GlassButton icon="plus" label="New bot" onPress={() => router.push('/new-bot')} />
        </View>
      </View>
    </View>
  )
})

// Threads, Bots and Routines, in the dock's order. Search opens by pulling the Bots list down; the swipe to the right
// that pulled it out of the first page is gone (KHA-79).
type Page = 0 | 1 | 2
const LAST: Page = 2
const PAGE_NAMES = ['threads', 'bots', 'routines'] as const

/** Room under a page's message box for the dock: the box sits DOCK_GAP above the dock (it keeps its own home-bar
 *  padding, which the dock already covers). */
export function useDockLift() {
  const insets = useSafeAreaInsets()
  return dockTop(insets.bottom) + DOCK_GAP - Math.max(insets.bottom, 10)
}

export default function Main() {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const [page, setPage] = useState<Page>(0)
  // Routines is drawn the first time you visit it, Bots once the phone is idle after the start; both are then kept, so
  // Home opens as fast as before and the first tap on Bots doesn't wait for its page (KHA-159).
  const [seen, setSeen] = useState<Record<Page, boolean>>({ 0: true, 1: false, 2: false })
  useEffect(() => { startThreadTasks() }, [])
  const ready = useGroove((st) => st.startupReady)
  useEffect(() => (ready ? whenIdle(() => setSeen((v) => (v[1] ? v : { ...v, 1: true }))) : undefined), [ready])
  const failed = useRoutines((st) => failedCount(st.data))
  const needsYou = useFromTasks(needsYouCount)
  const recording = useGroove((st) => st.recording)
  const pos = useSharedValue(0)
  const start = useSharedValue(0)
  const land = (tab: Page) => {
    if (page !== tab) Keyboard.dismiss()
    setPage(tab)
    setSeen((v) => (v[tab] ? v : { ...v, [tab]: true }))
  }

  // A chat or Search slides in from the right over the pages and the dock stays below it. Swiping it to the right
  // (or Back, or any dock button) slides it away again (Owner, 8 Dec 2026).
  const [layer, setLayer] = useState<Layer | null>(null)
  const [focusSearch, setFocusSearch] = useState(0)
  useRoutineReads(page === 2 && !layer)
  const layerX = useSharedValue(width)
  // 1: the layer came in from the right (a chat, Search from its button); -1: from the left (Search pulled out of
  // Home with a swipe to the right). It leaves the way it came.
  const [side, setSide] = useState<1 | -1>(1)
  const sideV = useSharedValue(1)
  const endFlight = useFlight((st) => st.land)
  const aim = useFlight((st) => st.aim)
  // Set from the moment a chat starts to leave until the next one is opened: a new tap counts as a new chat then.
  const closing = useRef(false)
  // The same for the UI thread: a leaving chat takes no more touches, they go to the page under it.
  const leaving = useSharedValue(false)
  // A chat opened in the meantime stays.
  const dropLayer = () => { if (closing.current) { setLayer(null); endFlight() } }
  const leave = () => { closing.current = true; aim(); glideIn.current = null; Keyboard.dismiss(); screenShown(PAGE_NAMES[page]) }
  const focusField = () => setFocusSearch((n) => n + 1)
  const glideIn = useRef<(() => void) | null>(null)
  const layerKind = useRef<Layer['kind']>('chat')
  const glideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const startGlide = () => {
    clearTimeout(glideTimer.current)
    const glide = glideIn.current
    glideIn.current = null
    // Closed again before it started: nothing to slide in.
    if (glide) afterDrawing(() => { if (!closing.current) { glide(); screenShown(layerKind.current) } })
  }
  const showLayer = (next: Layer, from: 1 | -1 = 1, rect?: Rect) => {
    const search = next.kind === 'search'
    const bot = rect && next.kind === 'chat' ? useGroove.getState().bots.find((b) => b.profile === next.profile) : undefined
    // The bot's picture leaves its place in the list and glides to the top of its chat (KHA-161).
    const move = layerMove(layer, next, closing.current)
    if (move === 'enter' && bot && rect && next.kind === 'chat') useFlight.getState().start({ key: next.profile, bot, from: rect })
    else if (move !== 'return') endFlight()
    closing.current = false
    leaving.value = false
    layerKind.current = next.kind
    if (move === 'return') { layerX.value = withSpring(0, pageSpring()); screenShown(next.kind) }
    else if (move === 'enter') {
      clearTimeout(glideTimer.current)
      setSide(from)
      sideV.value = from
      cancelAnimation(layerX)
      layerX.value = from * width
      // The search field takes the cursor once Search is in place, so the keyboard doesn't rise during the slide.
      glideIn.current = () => { layerX.value = withSpring(0, pageSpring(), (done) => { if (done) scheduleOnRN(search ? focusField : aim) }) }
      // A chat slides in once it is drawn: drawing it during the slide held the page still and then made it leap
      // (Owner's recording, 24 Dec 2026). It never waits longer than CHAT_WAIT.
      if (search) startGlide()
      else glideTimer.current = setTimeout(startGlide, CHAT_WAIT)
    } else if (search) focusField()
    setLayer(next)
  }
  const closeLayer = () => {
    leave()
    leaving.value = true
    layerX.value = withSpring(sideV.value * width, pageSpring(), (done) => { if (done) scheduleOnRN(dropLayer) })
  }
  // The Bots list (and every other open() on this screen) opens its chat over the pages.
  useEffect(() => {
    openOver = (profile, from) => showLayer({ kind: 'chat', profile }, 1, from)
    return () => { openOver = null }
  })
  // Links (Share Sheet, Siri, widgets, notifications): every chat, the main bot's too, opens over the pages.
  useEffect(() => setMainOpener((profile) => showLayer({ kind: 'chat', profile })))
  // The same functions on every draw, so the pages and the thread list only draw again for their own changes.
  const show = useRef(showLayer)
  show.current = showLayer
  const openKey = useCallback((key: string) => { useGroove.getState().openChat(key); show.current({ kind: 'chat', profile: key }) }, [])
  const openSearch = useCallback(() => show.current({ kind: 'search' }), [])
  // Both page swipes are made once and stay the same when this screen draws again, see lib/steady.ts.
  const calls = useSteady({ leave, dropLayer, settleDrawer: (open: boolean) => settleDrawer(open), land: (tab: Page) => land(tab) })
  const layerPan = usePanGesture(useMemo(() => ({
    enabled: !recording,
    // Only a drag back the way it came closes it; anything else is the chat's own.
    activeOffsetX: side > 0 ? [-10000, 14] : [-14, 10000],
    failOffsetY: [-12, 12],
    onActivate: () => { 'worklet'; cancelAnimation(layerX) },
    onUpdate: (e: PanGestureActiveEvent) => { 'worklet'; layerX.value = sideV.value > 0 ? Math.max(0, e.translationX) : Math.min(0, e.translationX) },
    onDeactivate: (e: PanGestureActiveEvent) => {
      'worklet'
      const away = sideV.value * layerX.value
      if (away > width / 3 || sideV.value * e.velocityX > 600) {
        leaving.value = true
        scheduleOnRN(calls.leave)
        layerX.value = withSpring(sideV.value * width, pageSpring(e.velocityX), (done) => { if (done) scheduleOnRN(calls.dropLayer) })
      } else layerX.value = withSpring(0, pageSpring(e.velocityX))
    },
  }), [recording, side, width]))
  const layerStyle = useAnimatedStyle(() => ({ transform: [{ translateX: layerX.value }], pointerEvents: leaving.value ? 'none' : 'auto' }))
  // Out of sight is gone: the spring's last bit nobody sees took as long again.
  useAnimatedReaction(() => leaving.value && Math.abs(layerX.value) > width - 2, (gone, before) => { if (gone && !before) scheduleOnRN(dropLayer) })

  const go = (tab: Page) => {
    // To another page: the bot's picture has no row to glide back to there, it hung over that page instead.
    if (layer && tab !== page) endFlight()
    if (layer) closeLayer()
    else if (page !== tab) Keyboard.dismiss()
    // Draw the page before it slides in.
    const glide = () => { pos.value = withSpring(tab, pageSpring()) }
    if (seen[tab]) glide()
    else {
      setSeen((v) => ({ ...v, [tab]: true }))
      afterDrawing(glide)
    }
    setPage(tab)
  }
  // The thread list slides in from the left over Threads (Owner, 19 Dec 2026), as the Mac's side column.
  const drawer = useSharedValue(0)
  const pulling = useSharedValue(false)
  const closeFrom = useSharedValue(1)
  // Only flipped once a swipe has settled, so nothing re-renders while your finger moves.
  const [drawerOpen, setDrawerOpen] = useState(false)
  const panelW = drawerWidth(width)
  useEffect(() => { if (!layer) screenShown(drawerOpen ? 'list' : PAGE_NAMES[page]) }, [layer, drawerOpen, page])
  const settleDrawer = (open: boolean) => {
    setDrawerOpen(open)
    if (open) { Keyboard.dismiss(); haptic('selection') }
  }
  const closeDrawer = useCallback(() => {
    drawer.value = withSpring(0, drawerSpring())
    setDrawerOpen(false)
  }, [drawer])
  // Tap beside the list, or drag the main screen back, to close it.
  const closePan = usePanGesture({
    activeOffsetX: [-10, 10],
    failOffsetY: [-14, 14],
    onActivate: () => { 'worklet'; closeFrom.value = drawer.value },
    onUpdate: (e) => { 'worklet'; drawer.value = Math.max(0, Math.min(1, closeFrom.value + e.translationX / panelW)) },
    onDeactivate: (e) => {
      'worklet'
      const to = drawerTarget(drawer.value, e.velocityX, panelW)
      drawer.value = withSpring(to, drawerSpring(e.velocityX / panelW))
      scheduleOnRN(settleDrawer, to === 1)
    },
  })
  const pager = usePanGesture(useMemo(() => ({
    enabled: !recording,
    activeOffsetX: [-14, 14],
    failOffsetY: [-12, 12],
    onActivate: (e: PanGestureActiveEvent) => {
      'worklet'
      start.value = pos.value
      cancelAnimation(pos)
      // On Threads a swipe to the right pulls the thread list out.
      pulling.value = pos.value < 0.02 && e.translationX > 0
      if (pulling.value) cancelAnimation(drawer)
    },
    onUpdate: (e: PanGestureActiveEvent) => {
      'worklet'
      if (pulling.value) { drawer.value = Math.max(0, Math.min(1, e.translationX / panelW)); return }
      const v = start.value - e.translationX / width
      // A little give past the first and last page.
      pos.value = v < 0 ? v * 0.25 : v > LAST ? LAST + (v - LAST) * 0.25 : v
    },
    onDeactivate: (e: PanGestureActiveEvent) => {
      'worklet'
      if (pulling.value) {
        pulling.value = false
        const to = drawerTarget(drawer.value, e.velocityX, panelW)
        drawer.value = withSpring(to, drawerSpring(e.velocityX / panelW))
        scheduleOnRN(calls.settleDrawer, to === 1)
        return
      }
      const fling = -e.velocityX / width
      let target = Math.round(pos.value + fling * 0.18)
      target = Math.max(0, Math.min(LAST, Math.max(Math.floor(start.value) - 1, Math.min(Math.ceil(start.value) + 1, target))))
      pos.value = withSpring(target, pageSpring(fling))
      scheduleOnRN(calls.land, target as Page)
    },
  }), [recording, width, panelW]))
  const scrub = (value: number, done: boolean) => {
    if (!done) { cancelAnimation(pos); pos.value = value; return }
    go(Math.round(value) as Page)
  }
  const row = useAnimatedStyle(() => ({ transform: [{ translateX: -pos.value * width }] }))
  // The main screen stays where it is and sinks into the background while the list comes in over it, so there is no
  // hard edge moving across the phone (Owner, 24 Dec 2026, KHA-159; before, the screen slid aside like a card).
  const aside = useAnimatedStyle(() => ({ transform: [{ translateX: drawer.value * ASIDE }] }))
  const dim = useAnimatedStyle(() => ({ opacity: drawer.value * 0.94 }))
  const lift = useDockLift()
  // Pages without a message box draw the dock's background themselves, so it slides with them.
  const pageView = (i: Page, child: React.ReactNode, backdrop = true) => (
    <View style={{ width }} pointerEvents={page === i ? 'auto' : 'none'} accessibilityElementsHidden={page !== i || !!layer}
      importantForAccessibility={page === i && !layer ? 'auto' : 'no-hide-descendants'}>
      {child}
      {backdrop && <DockBackdrop height={dockTop(insets.bottom)} />}
    </View>
  )
  return (
    <View style={s.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      <Animated.View style={[StyleSheet.absoluteFill, s.main, aside]}
        accessibilityElementsHidden={drawerOpen} importantForAccessibility={drawerOpen ? 'no-hide-descendants' : 'auto'}>
      <PageSwipe.Provider value={pager}>
        <GestureDetector gesture={pager}>
          <Animated.View style={[s.pages, { width: width * 3 }, row]}>
            {pageView(0, <PageShown.Provider value={page === 0 && !layer}><ThreadsPage lift={lift} onSearch={openSearch} onOpen={openKey} /></PageShown.Provider>, false)}
            {pageView(1, seen[1] && <BotsPage search={openSearch} />)}
            {pageView(2, seen[2] && <RoutinesPage />)}
          </Animated.View>
        </GestureDetector>
      </PageSwipe.Provider>
      {layer && (
        <PageSwipe.Provider value={layerPan}>
          <GestureDetector gesture={layerPan}>
            <Animated.View style={[StyleSheet.absoluteFill, s.layer, layerStyle]}>
              {layer.kind === 'chat'
                ? <FlightX.Provider value={layerX}><ChatView key={layer.profile} profile={layer.profile} find={layer.find} dock={{ lift, onBack: closeLayer, onReady: startGlide, onSwitch: openKey }} /></FlightX.Provider>
                : <SearchPage active focusKey={focusSearch} onOpen={(profile, find) => { haptic('selection'); useGroove.getState().openChat(profile); showLayer({ kind: 'chat', profile, find }) }} onClose={closeLayer} />}
            </Animated.View>
          </GestureDetector>
        </PageSwipe.Provider>
      )}
      <Flyer x={layerX} />
      {/* The dock's icons float over each page's own black glass background (DockBackdrop). */}
      <View style={[s.barWrap, { paddingBottom: dockPad(insets.bottom) }]} pointerEvents="box-none">
        <TabBar pos={pos} page={page} onPick={(tab) => go(tab)} onScrub={scrub} routinesBadge={failed} threadsBadge={needsYou} />
      </View>
      <Animated.View style={[StyleSheet.absoluteFill, s.dim, dim]} pointerEvents="none" />
      {drawerOpen && (
        <GestureDetector gesture={closePan}>
          <Pressable style={StyleSheet.absoluteFill} onPress={closeDrawer} accessibilityRole="button" accessibilityLabel="Close threads" />
        </GestureDetector>
      )}
      </Animated.View>
      <ThreadsDrawer open={drawerOpen} progress={drawer} onSettled={settleDrawer} onClose={closeDrawer} onOpen={openKey} />
    </View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  main: { backgroundColor: colors.bg, overflow: 'hidden' },
  dim: { backgroundColor: colors.bg },
  homeWelcome: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, gap: 8 },
  avatarCircle: { width: 76, height: 76, borderRadius: 38, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  greeting: { color: colors.text, fontSize: 23, textAlign: 'center', fontWeight: '600' },
  greetingBy: { color: colors.text2, fontSize: 17, textAlign: 'center' },
  homeHeadCenter: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center' },
  homeBotPill: { flexDirection: 'row', alignItems: 'center', gap: 8, height: size.pill, borderRadius: size.pill / 2, paddingLeft: 7, paddingRight: 16 },
  homeBotName: { color: colors.text, fontSize: 17, fontWeight: '600', flexShrink: 1 },
  homeHeadRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  homeAction: { padding: 12 },
  homeLabel: { color: colors.text, fontSize: 14, fontWeight: '500' },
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
  addGroup: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 10, minHeight: 44, paddingHorizontal: 20, marginTop: 14 },
  addGroupText: { color: colors.text3, fontSize: 15 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 11, minHeight: 78, backgroundColor: colors.bg },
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
  pages: { flex: 1, flexDirection: 'row' },
  layer: { backgroundColor: colors.bg },
  barWrap: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center' },
  fadeTop: { position: 'absolute', top: 0, left: 0, right: 0 },
  fadeBottom: { position: 'absolute', bottom: 0, left: 0, right: 0 },
}))

/** A pinned bot: its big avatar, acting out what it is doing (KHA-120), and its name. */
function PinnedBot({ bot, size: big, ...rest }: { bot: Bot; size: number } & Omit<ComponentProps<typeof PressScale>, 'children' | 'onPress'>) {
  const s = useStyles()
  const mode = useShownMode(useGroove((st) => workMode(st.chats[bot.profile])))
  const face: FaceRef = useRef(null)
  return (
    <PressScale {...rest} onPress={() => flightRect(face, (r) => open(bot.profile, r))}>
      <View>
        <Grounded profile={bot.profile} viewRef={face}><AnimatedAvatar bot={bot} size={big} mode={mode} dots={false} /></Grounded>
        <View style={[s.star, big < 100 && s.starSmall]}><Icon name="star.fill" size={big < 100 ? 10 : 12} color="#fff" /></View>
      </View>
      <Text style={[s.featuredName, { maxWidth: big + 24 }]} numberOfLines={1}>{bot.name}</Text>
    </PressScale>
  )
}

/** A bot's picture in the list. It is gone while it is on its way to the chat and back (Flyer draws it then). */
function Grounded({ profile, viewRef, children }: { profile: string; viewRef: FaceRef; children: ReactNode }) {
  const away = useFlight((st) => st.flight?.key === profile)
  return <View ref={viewRef} collapsable={false} style={away ? { opacity: 0 } : undefined}>{children}</View>
}
