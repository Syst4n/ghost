/**
 * One bot's chat: a native list that starts at the newest message and a composer pinned above the keyboard.
 * Used as its own page and, with `home`, as the main bot's Home page on the main screen:
 * no back button, the composer sits above the dock, and only this visit's messages show until you ask for the rest.
 */
import { placeSignIns, type SignInRow } from '@shared/lib/secure'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import { ActivityIndicator, Alert, AppState, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type ScrollViewProps } from 'react-native'
import { SecureAsks, SignIn, useSignIns } from '../../components/SecureAsk'
import { ChatApprovals } from '../../components/ApprovalTray'
import { useApprovals } from '../../lib/approvals'
import { FlashList, type FlashListRef } from '@shopify/flash-list'
import { KeyboardChatScrollView, KeyboardController, KeyboardStickyView, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { LinearGradient } from 'expo-linear-gradient'
import { BlurView } from 'expo-blur'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import Animated, { useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { softIn, softOut, softPop, softShrink, softTiming } from '../../lib/soft'
import { chatFrozen } from '../../lib/chatFreeze'
import { useFollow } from '../../lib/follow'
import { createGlide } from '../../lib/glide'
import { TRACING, trace } from '../../lib/chatTrace'
import { SELF_TEST, hands } from '../../lib/selfTest'
import { foldRelays, groupSteps, isDeleted, isSilent, messageKey, type DeletedKeys } from '@shared/lib/chat'
import { visitRows } from '@shared/lib/home'
import { onMoved } from '@shared/lib/moved'
import { placeThreads, type ThreadRow } from '@shared/lib/threadRows'
import { filesInText } from '@shared/lib/files'
import { splitCards } from '@shared/lib/cards'
import { AHEAD_SCREENS } from '@shared/lib/chatWindow'
import type { Bot, Item, ToolItem } from '@shared/types'
import { loadOlderHistory, useGroove } from '../../lib/store'
import { Avatar } from '../../components/Avatar'
import { AnimatedAvatar, GrowOnWork, useShownMode } from '../../components/WorkGlyph'

/** The bot at the top of the chat (KHA-121): a bigger avatar, then its name on a mirror-glass pill. The whole block
 *  hangs below the status bar and Dynamic Island instead of growing up into them. */
/** Room between the bot and its name. The bot sits above the name, not over it: its moves (the browsing orbit, the
 *  grow when Owner sends) covered the name (Owner, 20 Dec 2026). The header bot's orbit is drawn tight and grows from
 *  its bottom, so it stays inside this gap. A little closer since 22 Dec 2026 (Owner), with the orbit drawn on the
 *  bot's edge. */
const HERO_GAP = 5
const HERO_NAME = 30
const HERO_SUB = 16
const heroHeight = (sub: boolean) => HERO_AVATAR + HERO_GAP + HERO_NAME + (sub ? HERO_SUB : 0)
import { isWorking, workMode } from '@shared/lib/workMode'
import { ApprovalCard, Bubble, ChatKey, ClampAnchor, ErrorLine, isPagePath, LatestPages, MetaLine, RowSize, StatusLine, ToolRow, type KeepInPlace } from '../../components/ChatItems'
import { Composer } from '../../components/Composer'
import { ThreadCard } from '../../components/ThreadCard'
import { HandoffLine } from '../../components/HandoffLine'
import { RevealTimes, Timed } from '../../components/Reveal'
import { Icon } from '../../components/Icon'
import { Glass } from '../../components/Glass'
import { GlassButton } from '../../components/GlassButton'
import { GlassMenu } from '../../components/GlassMenu'
import { composerEdge } from '../../lib/composerEdge'
import { SkeletonChat } from '../../components/Skeleton'
import { FlightX, HERO_AVATAR, HERO_TOP, useFlight } from '../../lib/flight'
import { haptic } from '../../lib/haptics'
import { useHubDown } from '../../lib/hubDown'
import { size, useColors, themedStyles } from '../../theme'
import { standsAtEnd, firstRow, isAnswering, gapBetween, justSent, keptStart, olderStart, withWork, type WorkRow } from '../../lib/workRows'
import { maySilence } from '../../lib/streamText'
import { confirmDeleteThread, endThread, isThreadKey, profileOf, reopenThread, threadIdOf, threadOf, useThreads } from '../../lib/threads'

type Row = Item | SignInRow | ThreadRow | WorkRow | { kind: 'status'; id: string; quiet?: boolean }

/** Same visibility rules as the PC transcript: silent replies hidden, replies shown whole, tool calls grouped. */
function rowsFor(items: Item[], deleted?: DeletedKeys, working = false): Row[] {
  const kept: Item[] = []
  for (const it of foldRelays(items, working)) {
    if ((it.kind === 'user' || it.kind === 'assistant' || it.kind === 'incoming') && !(it.kind === 'assistant' && it.streaming) &&
      isDeleted(deleted, messageKey(it.kind === 'user' ? 'user' : 'assistant', it.text), it.ts)) continue
    if ((it.kind === 'assistant' || it.kind === 'incoming') && isSilent(it.text)) continue
    if (it.kind === 'assistant' && !it.text.trim() && !it.image) continue
    if (it.kind === 'assistant' && it.streaming && maySilence(it.text)) continue
    kept.push(it)
  }
  // Keep progress messages visible between tool groups (shared lib/chat groupSteps).
  return groupSteps(kept, working)
}

/** The main bot's chat on Home (Owner, 8 Dec 2026). */
export type HomeChat = {
  /** Home is the page on screen (the pager can hold it off screen). */
  active: boolean
  /** Room under the composer for the dock. */
  lift: number
  /** Drawn at the top instead of Back / the bot / the menu. */
  header: ReactNode
  /** Only messages from this time (seconds) on; null shows the whole chat. */
  since: number | null
  /** Shown in the middle while nothing has been said since `since`. */
  empty: ReactNode
  /** Pulling the chat down past its top shows the older messages (Owner, 9 Dec 2026: a swipe down instead of the
   *  Load old messages button). Only while `since` hides them. */
  onPullOlder?: () => void
}

/** A bot's chat opened from the Bots page: drawn over the pages, with the dock still below it (Owner, 8 Dec 2026). */
export type DockedChat = {
  /** Room under the composer for the dock. */
  lift: number
  /** Back closes the chat and shows the Bots page again. */
  onBack: () => void
  /** The chat has drawn its newest messages, so sliding it in no longer competes with that. */
  onReady?: () => void
  /** Shows another chat in this place (a routed thread moved to another bot, KHA-124). */
  onSwitch?: (chatKey: string) => void
}

// React 19 passes ref as a normal prop, so the list's ref reaches the scroll view underneath.
// The composer rides the keyboard `insets.bottom - 8` lower than the keyboard's own top (its home-bar padding is
// not needed then), so the messages lift by that much less: before, they lifted by the whole keyboard and left a
// wide empty gap between the last message and the box (Owner, 8 Dec 2026).
// On Home and over the pages the composer also gives back the dock's room (`lift`) when the keyboard is up, so the
// messages lift by that much less too; before, the last message and the typing dots floated a dock's height above
// the box (Owner, 8 Dec 2026).
function ChatScroll(props: ScrollViewProps & { ref?: Ref<any> }) {
  const insets = useSafeAreaInsets()
  const lift = useContext(LiftContext)
  const boxRoom = useContext(BoxRoomContext)
  // The list's own ref, and the one that follows an answer (lib/follow).
  const attach = useContext(FollowContext)
  const own = props.ref
  const both = useCallback((view: any) => {
    if (typeof own === 'function') own(view)
    else if (own) own.current = view
    attach?.(view)
  }, [own, attach])
  if (Platform.OS === 'web') return <ScrollView {...props} />
  // The message box's height is room under the messages (a scroll inset), not padding of the list's content: a
  // change of the content's padding made the list lay every row out again, and doing that while the keyboard came
  // or went (holding a message, swiping to reply, sending) left rows drawn over each other (Owner, 21 Dec 2026).
  // While the hold menu is up the keyboard handling is frozen, so the chat stays still behind it (lib/chatFreeze).
  return <KeyboardChatScrollView {...props} ref={both} keyboardLiftBehavior="whenAtEnd" offset={Math.max(0, insets.bottom - 8) + lift}
    extraContentPadding={boxRoom ?? undefined} freeze={chatFrozen} />
}
const LiftContext = createContext(0)
const BoxRoomContext = createContext<SharedValue<number> | null>(null)
const FollowContext = createContext<((view: any) => void) | null>(null)

/** The composer's last height, so a chat opens with the right space under the messages instead of correcting it
 *  (and scrolling) a moment later. */
let lastComposerHeight = 72
/** How far your finger pulls the chat down (towards older messages) before the keyboard goes away. */
const DISMISS_PULL = 6
/** An opening chat shows once nothing moved for this many frames, or after at most this many. */
const STILL_FRAMES = 3
const MAX_SETTLE_FRAMES = 24
/** The blur behind the bot at the top: how far down each layer reaches (parts of the header), and its strength. */
const HEAD_BLUR = [0.96, 0.84, 0.7]
const HEAD_BLUR_STEP = 9
/** This close to the oldest loaded message, the page before it is fetched from the PC. It takes about 2 s, and a fast
 *  flick goes 13 screens a second: at 8 screens the top was there 0.6 s later (Owner's iPhone, 30 Dec 2026). */
const FETCH_SCREENS = 24
/** How far Home is pulled down past its top before letting go shows the older messages. */
const PULL_OLDER = 64

/** `find`: opened from a Search result, so the chat starts on Find in Chat with that word, at the newest match. */
export function ChatView({ profile: chatKey, home, dock, find }: { profile: string; home?: HomeChat; dock?: DockedChat; find?: string }) {
  const colors = useColors()
  const s = useStyles()
  // `chatKey` is the bot's profile for its own chat, or "profile~threadId" for one of its threads (KHA-79).
  const profile = profileOf(chatKey)
  const thread = useThreads((st) => (isThreadKey(chatKey) ? st.byProfile[profile]?.find((t) => t.id === threadIdOf(chatKey)) : undefined))
  const bot = useGroove((s) => s.bots.find((b) => b.profile === profile))
  const chat = useGroove((s) => s.chats[chatKey])
  const hubDown = useHubDown()
  const insets = useSafeAreaInsets()
  const screenH = useWindowDimensions().height
  // The bot at the top is bigger now, with its name under it (KHA-120), all of it under the safe area (KHA-121).
  const heroTop = insets.top + HERO_TOP
  const header = heroTop + heroHeight(!!thread) + 10
  const buttonTop = heroTop + (HERO_AVATAR - size.button) / 2
  const shade = heroTop + HERO_AVATAR + HERO_GAP
  const lift = home?.lift ?? dock?.lift ?? 0
  const edge = composerEdge(insets.bottom, lift)
  const rideUp = Math.max(0, insets.bottom - 8) + lift
  const since = home ? home.since : null
  const homeActive = home?.active ?? true
  const pullOlder = home?.onPullOlder
  // Something older than this visit to show: earlier messages on the phone, or a page still on the PC.
  const olderExists = !!pullOlder && ((chat?.older ?? 0) > 0 || (chat?.items ?? []).some((it) => it.ts !== undefined && since !== null && it.ts < since))
  // 0: not pulled, 1: pulled past the top, 2: far enough that letting go shows the older messages.
  const [pull, setPull] = useState<0 | 1 | 2>(0)
  const [composerH, setComposerHeight] = useState(lastComposerHeight)
  const boxRoom = useSharedValue(lastComposerHeight)
  const keyboard = useReanimatedKeyboardAnimation()
  const setComposerH = useCallback((h: number) => { lastComposerHeight = h; boxRoom.value = h; setComposerHeight(h) }, [boxRoom])
  // The list stays hidden until it has drawn its newest rows at the bottom, so opening a chat doesn't show the
  // list measuring itself (it went up, then down again: Owner, 8 Dec 2026). A fallback shows it regardless.
  const [drawn, setDrawn] = useState(false)
  const lastContentH = useRef(0)
  // It shows once its height and the message box's have stood still for a few frames; before, it came up a frame after
  // loading and then moved up by the difference (Owner's recording, 24 Dec 2026).
  const showList = useCallback(() => {
    let was = -1
    let still = 0
    const settleIn = (tries: number) => requestAnimationFrame(() => {
      // Standing still at the end, by the phone's own word: asking again each frame made it flip between two places,
      // in one of 16 openings while the chat was already fading in (30 Dec 2026).
      const p = lastPos.current
      const atEnd = Platform.OS === 'web' || standsAtEnd({ content: lastContentH.current, room: boxRoom.value + lift, window: screenH, y: p.y, inset: p.inset, screen: p.screen })
      if (!atEnd || Platform.OS === 'web') toEnd(false, 'opening')
      const now = lastContentH.current + boxRoom.value + moves.current * 1e7
      still = now === was && atEnd ? still + 1 : 0
      was = now
      if (still < STILL_FRAMES && tries > 0) { settleIn(tries - 1); return }
      setDrawn(true)
    })
    toEnd(false, 'opening')
    settleIn(MAX_SETTLE_FRAMES)
    if (!find) stickRef.current(1500, false)
  }, [find, lift, screenH])
  const shownList = useSharedValue(0)
  const drawnRef = useRef(false)
  const ready = useRef(dock?.onReady)
  ready.current = dock?.onReady
  useEffect(() => {
    drawnRef.current = drawn
    if (!drawn) return
    trace('shown')
    shownList.value = withTiming(1, softTiming(260))
    ready.current?.()
  }, [drawn, shownList])
  const listShows = useAnimatedStyle(() => ({ opacity: shownList.value }))
  const stickRef = useRef<(ms: number, animated: boolean) => void>(() => {})
  useEffect(() => { const t = setTimeout(() => setDrawn(true), 700); return () => clearTimeout(t) }, [])
  // Where the finger started, to close the keyboard as soon as you pull the chat down to read.
  const dragFrom = useRef<number | null>(null)
  const list = useRef<FlashListRef<Row>>(null)
  // How far the newest message is from its place above the box, by the last scroll event and the height since then.
  const lastPos = useRef({ y: 0, screen: 0, inset: 0, height: 0 })
  const moves = useRef(0)
  const quietUntil = useRef(0)
  const leftToEnd = useRef(() => lastContentH.current + lastPos.current.inset - lastPos.current.screen - lastPos.current.y).current
  const glide = useRef(createGlide({
    left: leftToEnd,
    start: (why) => {
      if (following()) return false
      trace('end', 1, undefined, undefined, why)
      // Close by, the scroll view goes there itself. From far up FlashList is needed: it draws the last rows, puts the
      // list two screens before them and scrolls. But it aims at the last row without the room for the box and the
      // keyboard, stopped there and then went on (Owner, 30 Dec 2026: "one extra stop"), so as soon as the list is two
      // screens away (its first "still", see settle) the scroll view takes over and goes all the way.
      far.current = false
      if (Platform.OS === 'web') void list.current?.scrollToEnd({ animated: true })
      // A position older than the list's height says nothing. At the newest message iOS knows where the end is; from
      // anywhere else that move could start at the very top, over rows nobody has measured yet.
      else if (Math.abs(lastContentH.current - lastPos.current.height) > lastPos.current.screen / 2 ? atBottom.current : leftToEnd() < lastPos.current.screen * 2) nativeEnd()
      else {
        far.current = true
        farFrom.current = lastPos.current.y
        void list.current?.scrollToIndex({ index: Math.max(0, shownCount.current - 1), animated: true }).then(() => { if (far.current) takeOver() })
      }
    },
  })).current
  // While the bot works the chat follows its words in one move (lib/chase), not in a new scroll for each line.
  const working = useRef(false)
  const chase = useFollow({
    from: () => lastPos.current.y,
    end: () => lastContentH.current + lastPos.current.inset - lastPos.current.screen,
    move: (y) => list.current?.scrollToOffset({ offset: y, animated: false }),
    free: () => !touching.current && !holding.current && !chatFrozen.value,
    // Words that came in just as it stopped: on it goes. Where it stands is newer than the last scroll event told.
    onRest: (y) => {
      lastPos.current = { ...lastPos.current, y }
      if (atBottom.current && leftToEnd() >= 1 && !touching.current && !holding.current) toEnd(true, 'rest')
      else settle()
    },
  })
  const following = useRef(() => {
    if (chase.running()) { chase.aim(); return true }
    if (!working.current || leftToEnd() > lastPos.current.screen * 2) return false
    if (leftToEnd() >= 1) { trace('end', 2); chase.go() }
    return true
  }).current
  const nativeEnd = useRef(() => {
    (list.current?.getNativeScrollRef() as { scrollToEnd?: (o: { animated: boolean }) => void } | null | undefined)?.scrollToEnd?.({ animated: true })
  }).current
  const far = useRef(false)
  const farFrom = useRef(0)
  const shownCount = useRef(0)
  const takeOver = useRef(() => { far.current = false; glide.under(); nativeEnd() }).current
  useEffect(() => () => glide.stop(), [glide])
  const toEnd = useCallback((animated: boolean, why?: string) => {
    if (animated) { if (glide.moving() || !following()) glide.to(why); return }
    far.current = false
    chase.stop()
    glide.stop()
    trace('end', 0, undefined, undefined, why)
    void list.current?.scrollToEnd({ animated: false })
  }, [glide, chase, following])
  const asksOpen = useGroove((st) => st.asks.filter((a) => a.profile === profile && a.status === 'open').length)
  const approvalsHere = useApprovals((st) => st.list.filter((a) => a.profile === profile).length)
  // When the composer grows (a photo in the tray, a longer message), keep the last message in view above it, but
  // only when you are at the newest message: a swipe down that closes the keyboard also makes the composer taller
  // (it takes back the home bar's space), and that pulled a reader who was scrolling up back to the bottom (25 Nov).
  const lastComposerH = useRef(composerH)
  useEffect(() => {
    if (composerH > lastComposerH.current + 1 && atBottom.current && !touching.current && !chatFrozen.value) {
      // While the chat is still opening this happens at once, not as a visible scroll.
      const animated = mounted.current
      requestAnimationFrame(() => toEnd(animated, 'box'))
    }
    lastComposerH.current = composerH
  }, [composerH])
  // Find in Chat: a glass field in place of the composer, with the match count and up/down.
  const [finding, setFinding] = useState(!!find)
  const [query, setQuery] = useState(find ?? '')
  // From Search the field stays closed (no keyboard over the found message); from the menu it opens ready to type.
  const [findTyping, setFindTyping] = useState(!find)
  const [hit, setHit] = useState(0)
  const mounted = useRef(false)
  const atBottom = useRef(true)
  // A finger on the list or the list still gliding after a flick: the list never scrolls by itself then.
  const touching = useRef(false)
  // For a moment after you send, open the chat or come back to the app, the chat keeps to the newest message while
  // rows go in and get measured. Your own drag ends it at once.
  const stickUntil = useRef(0)
  const stickToBottom = useCallback((ms: number, animated: boolean) => {
    stickUntil.current = Date.now() + ms
    const follow = () => {
      if (Date.now() > stickUntil.current || touching.current || holding.current || chatFrozen.value) return
      atBottom.current = true
      toEnd(animated, 'stick')
    }
    requestAnimationFrame(follow)
    for (const t of [140, 360, 700, 1200, Math.max(1300, ms - 100)]) if (t < ms) setTimeout(follow, t)
  }, [])
  stickRef.current = stickToBottom
  // Messages already on screen when the chat opens stay still; only ones that arrive later animate in.
  const seen = useRef(new Set<string>())
  const rowsRef = useRef<Row[]>([])
  const chatRef = useRef(chat)
  chatRef.current = chat
  const seeded = useRef(false)

  // On Home the chat counts as open (read, no alert for it) only while Home is the page on screen and no other
  // page is pushed over it; a chat page opened from the Bots list closes it again when it goes.
  useFocusEffect(useCallback(() => {
    if (!homeActive) return
    useGroove.getState().openChat(chatKey)
    return () => useGroove.getState().closeChat(chatKey)
  }, [chatKey, homeActive]))
  useEffect(() => {
    const t = setTimeout(() => {
      for (const r of rowsRef.current) seen.current.add(r.id)
      mounted.current = true
    }, 400)
    return () => clearTimeout(t)
  }, [profile])

  const signins = useSignIns(profile)
  const deleted = useGroove((st) => st.deleted[profile])
  const busy = chat?.status === 'sending' || chat?.status === 'thinking' || chat?.status === 'streaming'
  working.current = busy
  const waiting = !hubDown && chat?.status === 'idle' && justSent(chat.items)
  // The thinking dots are the last row (not a list footer) so the list scrolls them into view.
  // The bot's own chat shows each of its threads where it began, as a card you open (KHA-85; the Mac and PC did
  // already). On Home only threads from this visit, or still open, so old ones don't pile up at the top.
  const botThreads = useThreads((st) => (isThreadKey(chatKey) ? undefined : st.byProfile[profile]))
  const rows = useMemo(() => {
    const items = visitRows(chat?.items ?? [], since)
    const cards = since === null ? signins : signins.filter((card) => card.at >= since * 1000)
    const shown = placeSignIns(rowsFor(items, deleted, !!chat && chat.status !== 'idle' && chat.status !== 'opening'), cards, profile, chatKey, (key) => !!threadOf(key))
    const threads = (botThreads ?? []).filter((t) => !t.archived && (since === null || t.created >= since || !t.done))
    const withThreads = threads.length ? placeThreads<Row>(shown, threads) as Row[] : shown
    const worked = withWork<Row>(withThreads, busy, items)
    // While the answer itself is being written, its words say enough: no status line under it.
    const last = worked[worked.length - 1]
    // A step line says what the bot is doing, so the status word under it would only repeat it.
    // Words that are coming in say it too.
    const quiet = (last?.kind === 'assistant' && !!last.streaming) || last?.kind === 'tools' && !!(last as WorkRow).live && (last as WorkRow).tools.some((t) => t.name !== '__note')
    return (busy || waiting) && !isAnswering(last) ? [...worked, { kind: 'status' as const, id: '~status', quiet }] : worked
  }, [chat?.items, chat?.status, busy, waiting, deleted, signins, profile, chatKey, since, botThreads])
  // The newest message that holds each page path; earlier cards for the same page are dropped (C1).
  const latestPages = useMemo(() => {
    const map = new Map<string, string>()
    for (const it of rows) {
      if (it.kind !== 'assistant' || it.streaming || !it.text) continue
      for (const p of filesInText(splitCards(it.text).body)) if (isPagePath(p)) map.set(p.toLowerCase(), it.id)
    }
    return map
  }, [rows])

  // Replies that come in while you're scrolled up: a "1 new message" pill, as on the PC.
  // (atBottom and touching are declared near the top so the composer effect can read them.)
  // Show more / Show less: hold the message still (see ClampAnchor); the chat doesn't follow the bottom meanwhile.
  const holding = useRef(false)
  const dragging = useRef(false)
  const settle = useCallback(() => {
    // Each step of the follow counts as a finished scroll to iOS, and one can be told late, with your finger back on.
    if (dragging.current || chase.running()) return
    trace('still')
    // (Not the "still" of a flick that was just stopped: the list has not left its place then.)
    if (far.current && lastPos.current.y !== farFrom.current) { takeOver(); return }
    glide.still()
    touching.current = false
    // Rows waiting while the list moved (see loadOlder) go in now that it is still.
    requestAnimationFrame(() => loadOlderRef.current(lastPos.current.y, lastPos.current.screen))
  }, [])
  // The chat follows new content only while you are at the newest message and not touching it (see onContentSize).
  // FlashList's own "autoscroll to bottom" is not used any more: it remembered "near the bottom" from the moment you
  // started to scroll up, and since the option was switched off while you scrolled (to stop it pulling you down) it
  // never updated that note again. The next change to the list (older messages going in above you, a reply arriving,
  // the reply quote making the box taller) then scrolled you to the bottom by itself (Owner, 8 Dec 2026, reported
  // again after 0.3.2 and 0.3.3).
  const onContentSize = useCallback((_w: number, h: number) => {
    const grew = h > lastContentH.current + 1
    lastContentH.current = h
    trace('content', h)
    if (chase.running()) chase.aim()
    // Older rows went in above: nothing new to follow, and where the chat stands is not known yet.
    if (Date.now() < quietUntil.current) return
    if (touching.current || holding.current || chatFrozen.value) return
    if (Date.now() < stickUntil.current) {
      atBottom.current = true
      // Once you see the chat, late rows (a refresh from the PC) move it softly instead of in one jump.
      const softly = drawnRef.current
      requestAnimationFrame(() => toEnd(softly, 'content-stick'))
      return
    }
    if (!grew || !mounted.current || !atBottom.current) return
    requestAnimationFrame(() => {
      if (atBottom.current && !touching.current && !holding.current && !chatFrozen.value) toEnd(true, 'content')
    })
  }, [])
  // A reply or step that arrives whole: FlashList can report the new size before it has laid the row out, so the
  // scroll above lands short. While you are at the newest message, follow again once the row is in (Owner, 19 Dec
  // 2026: "make sure new messages auto-scroll on the phone too").
  const lastRowKey = rows.length ? `${rows.length}:${rows[rows.length - 1]!.id}` : ''
  useEffect(() => {
    if (!lastRowKey || !mounted.current || !atBottom.current || touching.current || holding.current) return
    const follow = () => { if (atBottom.current && !touching.current && !holding.current && !chatFrozen.value) toEnd(true, 'row') }
    const frame = requestAnimationFrame(follow)
    const late = setTimeout(follow, 260)
    return () => { cancelAnimationFrame(frame); clearTimeout(late) }
  }, [lastRowKey, chat?.status])
  useEffect(() => trace('rows', rows.length, undefined, undefined, rows[rows.length - 1]?.kind), [lastRowKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => trace('open'), [chatKey])
  const keepInPlace = useCallback<KeepInPlace>((view, open, toggle) => {
    view.measureInWindow((_x, y0, _w, h0) => {
      holding.current = true
      chase.stop()
      toggle()
      const settle = (tries: number) => requestAnimationFrame(() => view.measureInWindow((_x1, y1, _w1, h1) => {
        const delta = open ? y1 - y0 : (y1 + h1) - (y0 + h0)
        if (Math.abs(delta) > 1) {
          const offset = (list.current?.getAbsoluteLastScrollOffset() ?? 0) + delta
          list.current?.scrollToOffset({ offset: Math.max(0, offset), animated: false })
        }
        if (tries > 0) settle(tries - 1)
        else setTimeout(() => { holding.current = false }, 300)
      }))
      requestAnimationFrame(() => settle(3))
    })
  }, [])
  const [unseen, setUnseen] = useState(0)
  const [away, setAway] = useState(false)
  const bubbleCount = rows.filter((r) => r.kind === 'assistant' || r.kind === 'incoming').length
  const lastCount = useRef(-1)
  useEffect(() => {
    if (lastCount.current >= 0 && bubbleCount > lastCount.current && !atBottom.current) setUnseen((n) => n + bubbleCount - lastCount.current)
    lastCount.current = chat?.loaded ? bubbleCount : -1
  }, [bubbleCount, chat?.loaded])
  rowsRef.current = rows
  // Sending while scrolled up jumps to your message, and the reply then follows it (KHA-57): before, the chat stayed
  // where you were and only the down arrow showed.
  const lastUserId = useMemo(() => { for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.kind === 'user') return rows[i]!.id; return '' }, [rows])
  const prevUserId = useRef(lastUserId)
  const seededUser = useRef(false)
  useEffect(() => {
    const sent = lastUserId && prevUserId.current !== lastUserId && mounted.current && seededUser.current
    prevUserId.current = lastUserId
    seededUser.current = true
    if (!sent) return
    trace('send')
    // Your message ends at the bottom, wherever you were: before, the box shrinking back, the reply quote going and
    // the thinking row arriving together could leave the chat short of your message (Owner, 21 Dec 2026).
    atBottom.current = true
    setUnseen(0)
    stickToBottom(1600, true)
  }, [lastUserId, stickToBottom])
  // Back in the app: if you were at the newest message when you left, you are there again once the chat has
  // caught up with the PC (the reload moved you somewhere up before: Owner, 21 Dec 2026). If you were reading
  // further up, the list keeps that message where it was.
  useEffect(() => {
    let wasAtBottom = true
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') { if (wasAtBottom) stickToBottom(3000, false) }
      else wasAtBottom = atBottom.current || Date.now() < stickUntil.current
    })
    return () => sub.remove()
  }, [stickToBottom])
  // A long chat opens with its newest few screens; older ones are added as you scroll up (shared lib/chatWindow).
  // FlashList keeps the message you are reading in place when rows go in above it.
  // The first drawn row is kept by its id, not its position: an older page from the PC or a refresh adds rows
  // at the top, and a position would then point at another row (undefined: not set yet, null: all drawn).
  const [fromId, setFromId] = useState<string | null | undefined>(undefined)
  useEffect(() => setFromId(undefined), [profile])
  // Rows from the PC never go in by themselves, also when the first one is gone or joined another (keptStart): only
  // loadOlder below brings them in, while nothing moves.
  const drawnRows = useRef<Row[]>([])
  const fromAt = fromId ? keptStart(rows, fromId, drawnRows.current) : -1
  // Every loaded message is in the list from the first frame, before the chat shows; the list draws only the ones near
  // the screen. Adding them just after it showed made each chat race down from far up (Owner, 30 Dec 2026). Only a chat
  // already showing its few preview rows keeps to those: there the rest would go in while you look.
  const previewed = useRef(false)
  if (drawn && !chat?.loaded) previewed.current = true
  const start = fromAt >= 0 ? fromAt : previewed.current ? firstRow(rows, screenH) : 0
  const hidden = fromId ? start : null
  const setHidden = useCallback((n: number) => setFromId(rowsRef.current[Math.max(0, n)]?.id ?? null), [])
  useEffect(() => {
    if (hidden === null && chat?.loaded && rows.length) setHidden(start)
  }, [hidden, chat?.loaded, rows.length, start, setHidden])
  // Rows from an older page go in above the reader: they are history, so they never play the arrival animation.
  const firstRowId = rows[0]?.id
  const prevFirst = useRef<string | undefined>(undefined)
  if (firstRowId !== prevFirst.current) {
    const was = prevFirst.current ? rows.findIndex((r) => r.id === prevFirst.current) : -1
    for (let i = 0; i < was; i++) seen.current.add(rows[i]!.id)
    prevFirst.current = firstRowId
  }
  const olderOnPC = chat?.older ?? 0
  const fetchingOlder = Boolean(chat?.loadingOlder)
  const shownRows = useMemo(() => (start ? rows.slice(start) : rows), [rows, start])
  shownCount.current = shownRows.length
  useEffect(() => { drawnRows.current = shownRows }, [shownRows])
  useEffect(() => trace('inlist', shownRows.length, start), [shownRows.length, start])
  // Only your own scrolling loads more: while the list opens it passes the top on its way to the newest
  // message, and FlashList's start callback then added every older row at once.
  const dragged = useRef(false)
  const adding = useRef(false)
  useEffect(() => { dragged.current = false }, [profile])
  // Older rows go in only once the list is still: putting them in above you while a fast flick is still gliding
  // moved the list under your finger and dropped you somewhere else in the chat (Owner, 4 Dec). The last position
  // is kept so the add runs as soon as the glide ends.
  // (lastPos is declared near the top, where the scrolling to the end reads it.)
  const loadOlder = useCallback((offsetY: number, screen: number) => {
    if (!dragged.current || adding.current || hidden === null || screen <= 0) return
    // The page before the loaded ones is fetched well ahead and while the list still moves: it stays out of the list
    // (keptStart) until that stands still. Before, a fast flick reached the top and waited there (30 Dec 2026).
    if (start === 0 && offsetY < FETCH_SCREENS * screen && olderOnPC && !fetchingOlder && since === null) {
      void loadOlderHistory(chatKey)
      return
    }
    if (touching.current || offsetY < 0 || offsetY > AHEAD_SCREENS * screen) return
    if (glide.moving() || chase.running() || far.current || holding.current || chatFrozen.value) return
    // The list grew and has not said where it stands since: the position is an old one.
    if (lastContentH.current - lastPos.current.height > screen / 2) return
    if (start > 0) {
      adding.current = true
      quietUntil.current = Date.now() + 300
      setHidden(olderStart(rowsRef.current, start, screen))
      return
    }
  }, [hidden, start, setHidden, olderOnPC, fetchingOlder, chatKey, since])
  /** A finger came down on the messages and moves them: the chat goes nowhere by itself any more. */
  const grab = useRef((y: number) => {
    trace('drag')
    far.current = false
    glide.stop()
    chase.stop()
    dragging.current = true
    dragged.current = true
    touching.current = true
    stickUntil.current = 0
    dragFrom.current = y
  }).current
  // The self-test's finger (lib/selfTest); in a normal build this does nothing.
  useEffect(() => {
    if (!SELF_TEST) return
    const mine = {
      key: chatKey,
      grab: () => grab(lastPos.current.y),
      flick: async (points: number) => {
        const view = list.current?.getNativeScrollRef() as { scrollTo?: (o: { y: number; animated: boolean }) => void } | null | undefined
        // Rows that went in above moved the chat down, and iOS has not told where it stands since.
        const at = lastPos.current.y + (dragging.current ? Math.max(0, lastContentH.current - lastPos.current.height) : 0)
        // Held for 130 ms, 100 points with the finger, then let go.
        for (let i = 1; i <= 8; i++) {
          view?.scrollTo?.({ y: Math.max(0, at + Math.sign(points) * 12.5 * i), animated: false })
          await new Promise((done) => setTimeout(done, 16))
        }
        view?.scrollTo?.({ y: Math.max(0, lastPos.current.y + points), animated: true })
        dragging.current = false
        dragFrom.current = null
      },
      arrow: () => toEnd(true),
    }
    hands.chat = mine
    return () => { if (hands.chat === mine) hands.chat = null }
  }, [chatKey, grab, toEnd])
  const loadOlderRef = useRef(loadOlder)
  loadOlderRef.current = loadOlder
  // Rows went in or a page came from the PC: once that is done, see if more are needed.
  useEffect(() => {
    if (!drawn || !dragged.current || fetchingOlder) return
    const t = setTimeout(() => { adding.current = false; loadOlderRef.current(lastPos.current.y, lastPos.current.screen) }, 400)
    return () => clearTimeout(t)
  }, [drawn, fetchingOlder, start, firstRowId])
  // The same from the first frame on: drawing more once the chat shows measures rows above and moves everything.
  const drawAhead = Math.round(screenH * 1.5)
  // On the phone the box's room is a scroll inset (see ChatScroll); the web preview has no inset, so it pads.
  const padForBox = Platform.OS === 'web' ? composerH : 0
  const listPad = useMemo(() => ({ paddingTop: header + 8, paddingBottom: padForBox + lift + 16, paddingHorizontal: size.edge + 4 }), [header, padForBox, lift])
  // On the phone ChatScroll already insets the scroll bar by the box (and the keyboard), so only the dock's room is
  // added here: adding the box again left the bar stopping half way up the screen (Owner, 22 Dec 2026).
  const barInsets = useMemo(() => ({ top: header, bottom: Platform.OS === 'web' ? composerH + lift : lift }), [header, composerH, lift])
  const olderHeader = useMemo(() => <OlderLoader busy={fetchingOlder} />, [fetchingOlder])
  // History that arrives after the open delay (a slow hub) is still history: mark it before it renders.
  if (chat?.loaded && !seeded.current) {
    seeded.current = true
    for (const r of rows) seen.current.add(r.id)
  }
  const notice = hubDown ? 'Can’t reach your PC right now.' : chat?.banner?.text
  // Home's greeting and picture rise with the keyboard, staying in the middle of the space left above the box
  // (Owner, 8 Dec 2026). The keyboard's own animation drives it, so it moves as smoothly as the keyboard.
  const greetingRise = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.max(0, Math.abs(keyboard.height.value) - rideUp) / 2 }],
  }))
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!finding || q.length < 2) return [] as number[]
    const out: number[] = []
    rows.forEach((r, i) => { if ((r.kind === 'user' || r.kind === 'assistant' || r.kind === 'incoming') && r.text.toLowerCase().includes(q)) out.push(i) })
    return out
  }, [rows, query, finding])
  const focusId = matches.length ? rows[matches[matches.length - 1 - (hit % matches.length)]!]?.id : undefined
  const focusRef = useRef(focusId)
  focusRef.current = focusId
  useEffect(() => {
    if (!matches.length) return
    const index = matches[matches.length - 1 - (hit % matches.length)]!
    // A match older than what is on screen: add rows down to it first; this runs again once they are in.
    if (index < start) { setHidden(Math.max(0, index - 10)); return }
    list.current?.scrollToIndex({ index: index - start, animated: true, viewPosition: 0.4 })
  }, [matches, hit, start])
  // Find in Chat looks through the whole chat: bring in what is still on the PC.
  useEffect(() => { if (finding && olderOnPC) void loadOlderHistory(chatKey, true) }, [finding, olderOnPC, chatKey])
  const closeFind = () => { setFinding(false); setQuery(''); setHit(0) }

  const leave = () => (dock ? dock.onBack() : router.back())
  const menu = [
    { id: 'profile', label: 'View Profile', icon: 'person.crop.circle' as const, onPress: () => router.push({ pathname: '/bot/[profile]', params: { profile } }) },
    { id: 'find', label: 'Find in Chat', icon: 'magnifyingglass' as const, onPress: () => { setHit(0); setFindTyping(true); setFinding(true) } },
    ...(thread ? [] : [{ id: 'new', label: 'Start a New Chat', icon: 'square.and.pencil' as const, disabled: busy || !chat?.items.length, onPress: () => {
      const go = () => useGroove.getState().newChat(profile).then(() => haptic('success')).catch((e: Error) => Alert.alert('Not now', e.message))
      if (Platform.OS !== 'ios') { void go(); return }
      Alert.alert('Start a new chat?', `${bot?.name ?? 'The bot'} keeps this conversation on your PC and starts fresh.`, [
        { text: 'Cancel', style: 'cancel' }, { text: 'Start New Chat', onPress: () => void go() },
      ])
    } }]),
    // A thread can be ended (it moves to Done on the phone and the PC) or deleted, from inside it too.
    ...(thread ? [
      thread.done
        ? { id: 'reopen', label: 'Reopen Thread', icon: 'arrow.uturn.backward.circle' as const, onPress: () => {
            void reopenThread(chatKey).then(() => haptic('success')).catch((e: Error) => Alert.alert('Not changed', e.message))
          } }
        : { id: 'end', label: 'End Thread', icon: 'checkmark.circle' as const, onPress: () => {
            void endThread(chatKey, busy ? () => useGroove.getState().stop(chatKey) : undefined)
              .then(() => { haptic('success'); leave() }).catch((e: Error) => Alert.alert('Not changed', e.message))
          } },
      { id: 'delete', label: 'Delete Thread', icon: 'trash' as const, destructive: true,
        onPress: () => confirmDeleteThread(chatKey, leave) },
    ] : []),
  ]

  const routed = !!thread?.route?.by
  const firstAskId = useMemo(() => rows.find((r) => r.kind === 'user')?.id, [rows])
  const onSwitch = dock?.onSwitch
  const switchTo = useCallback((key: string) => {
    if (onSwitch) onSwitch(key)
    else router.replace({ pathname: '/chat/[profile]', params: { profile: key } })
  }, [onSwitch])
  // This chat's bot handed the job to another one: go on there (KHA-133). Home stays under the new chat.
  const isHome = !!home
  const isShown = homeActive
  useEffect(() => onMoved(({ from, to }) => {
    if (from !== chatKey || !isShown) return
    if (isHome) router.push({ pathname: '/chat/[profile]', params: { profile: to } })
    else switchTo(to)
  }), [chatKey, isHome, isShown, switchTo])
  const renderItem = useCallback(({ item }: { item: Row }) => {
    if (!bot) return null
    // Every row is keyed by its message: FlashList reuses a row's component for another message as you scroll,
    // and without a key a long message's Show more height, a card's state or a page preview carried over to the next
    // one. The row then measured wrong, jumped, and drew on top of its neighbours (Owner, 22 Nov: stacked, flickering).
    switch (item.kind) {
      case 'user':
      case 'assistant':
      case 'incoming':
        {
          const fresh = mounted.current && !seen.current.has(item.id)
          seen.current.add(item.id)
          // Rows are keyed by their message: FlashList reuses a row's component for another message as you scroll,
          // and without a key a long message's Show more height, a card's state or a page preview carried over to the
          // next one; the row measured wrong, jumped and drew over its neighbours (Owner, 22 Nov: stacked, flickering).
          const bubble = <Timed key={item.id} ts={item.ts}><Bubble item={item} bot={bot} enter={fresh} /></Timed>
          // A routed thread: how the router handed it over, under your first message (KHA-124).
          if (item.kind === 'user' && routed && item.id === firstAskId) {
            return (
              <View key={item.id}>
                {focusRef.current === item.id ? <View style={s.found}>{bubble}</View> : bubble}
                <HandoffLine chatKey={chatKey} bot={bot} request={item.text} onMoved={switchTo} />
              </View>
            )
          }
          return focusRef.current === item.id ? <View key={item.id} style={s.found}>{bubble}</View> : bubble
        }
      case 'meta':
        return <MetaLine key={item.id} item={item} />
      case 'signin':
        return <SignIn key={item.id} card={item.card} />
      case 'tools':
        return <ToolRow key={item.id} tools={item.tools} live={item.live} took={item.took} />
      case 'approval':
        return <ApprovalCard key={item.id} item={item} profile={chatKey} />
      case 'thread':
        return <ThreadCard key={item.id} profile={profile} thread={item.thread} />
      case 'error':
        return <ErrorLine text={item.text} />
      case 'status':
        return <StatusLine text={chatRef.current?.activity ?? 'Thinking'} mode={workMode(chatRef.current) ?? 'thinking'} todos={chatRef.current?.todos} profile={profile} quiet={item.quiet} />
      case 'computer':
        return <MetaLine item={{ id: item.id, kind: 'meta', variant: 'notice', text: item.description }} />
      default:
        return null
    }
  }, [bot, s, chatKey, profile, routed, firstAskId, switchTo])

  // Every row tells the list when its height changes after it was drawn (see RowSize).
  const sizedItem = useCallback((info: { item: Row }) => <RowSize>{renderItem(info)}</RowSize>, [renderItem])

  if (!bot) return <View style={s.screen} />

  return (
    <View style={s.screen}>
      {chat?.status === 'opening' && !chat.items.length ? (
        home ? <View style={[s.openingHome, { bottom: composerH + lift + 16 }]}><ActivityIndicator color={colors.text3} /></View>
          : <SkeletonChat bottom={composerH + lift + 16} />
      ) : (
        <ChatKey.Provider value={chatKey}>
        <LiftContext.Provider value={lift}>
        <BoxRoomContext.Provider value={boxRoom}>
        <FollowContext.Provider value={chase.attach}>
        <RevealTimes>
        <LatestPages.Provider value={latestPages}>
        <ClampAnchor.Provider value={keepInPlace}>
        {/* A long chat takes a moment to draw the first time: shapes instead of an empty screen (Owner, 24 Dec 2026). */}
        {!drawn && !home && <View style={StyleSheet.absoluteFill} pointerEvents="none"><SkeletonChat bottom={composerH + lift + 16} /></View>}
        <Animated.View entering={home ? softIn : undefined} style={[s.listWrap, listShows]}>
        <FlashList
          ref={list}
          data={shownRows}
          onLoad={showList}
          onScrollBeginDrag={(e) => grab(e.nativeEvent.contentOffset.y)}
          onScrollEndDrag={(e) => {
            dragFrom.current = null
            dragging.current = false
            if (pull) setPull(0)
            if (olderExists && e.nativeEvent.contentOffset.y < -PULL_OLDER) { haptic('success'); pullOlder?.() }
            // no glide after the finger lifts: the scroll is over now; otherwise wait for the glide to end
            const v = e.nativeEvent.velocity?.y ?? 0
            // Pulled past the top it still springs back, and rows going in meanwhile showed.
            if (Math.abs(v) < 0.05 && e.nativeEvent.contentOffset.y >= 0) settle()
          }}
          onMomentumScrollEnd={settle}
          keyExtractor={(r) => r.id}
          renderItem={sizedItem}
          getItemType={rowType}
          renderScrollComponent={ChatScroll}
          onScroll={(e) => {
            const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent
            if (Math.abs(contentOffset.y - lastPos.current.y) > 1) moves.current++
            lastPos.current = { y: contentOffset.y, screen: layoutMeasurement.height, inset: e.nativeEvent.contentInset?.bottom ?? 0, height: contentSize.height }
            trace('scroll', contentOffset.y, contentSize.height, e.nativeEvent.contentInset?.bottom)
            // Pulling the chat down to read closes the keyboard right away, with the keyboard's own animation
            // (Owner, 8 Dec 2026: it sometimes stayed up, and the interactive drag glitched the chat).
            if (dragFrom.current !== null && contentOffset.y < dragFrom.current - DISMISS_PULL) {
              dragFrom.current = null
              if (Platform.OS !== 'web' && KeyboardController.isVisible()) void KeyboardController.dismiss()
            }
            if (olderExists) {
              const next = !touching.current || contentOffset.y >= -8 ? 0 : contentOffset.y < -PULL_OLDER ? 2 : 1
              if (next !== pull) { setPull(next); if (next === 2) haptic('selection') }
            }
            const gap = contentSize.height - contentOffset.y - layoutMeasurement.height
            atBottom.current = gap < 140
            if (atBottom.current && unseen) setUnseen(0)
            const far = gap > layoutMeasurement.height * 0.75
            if (far !== away) setAway(far)
            loadOlder(contentOffset.y, layoutMeasurement.height)
          }}
          scrollEventThrottle={TRACING ? 8 : 48}
          onContentSizeChange={onContentSize}
          maintainVisibleContentPosition={FROM_BOTTOM}
          drawDistance={drawAhead}
          contentContainerStyle={listPad}
          // The scroll bar runs between the header and the message box, not the whole phone (Owner, 8 Dec 2026).
          scrollIndicatorInsets={barInsets}
          // These insets are measured from the screen's edges already; iOS would add the safe areas a second time.
          automaticallyAdjustsScrollIndicatorInsets={false}
          ItemSeparatorComponent={Gap}
          keyboardDismissMode={Platform.OS === 'web' ? 'interactive' : 'none'}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={home ? null : chat?.loaded ? (
            <View style={s.hello}>
              <Avatar bot={bot} size={72} />
              <Text style={s.helloName}>{bot.name}</Text>
              <Text style={s.helloRole}>{bot.description || bot.role}</Text>
            </View>
          ) : null}
          ListHeaderComponent={olderHeader}
          alwaysBounceVertical
          ListFooterComponent={<><SecureAsks profile={profile} /><ChatApprovals profile={profile} /></>}
          extraData={`${chat?.activity ?? ''}|${workMode(chat) ?? ''}|${chat?.todos?.length ?? 0}|${focusId ?? ''}|${asksOpen}|${approvalsHere}`}
        />
        </Animated.View>
        </ClampAnchor.Provider>
        </LatestPages.Provider>
        </RevealTimes>
        </FollowContext.Provider>
        </BoxRoomContext.Provider>
        </LiftContext.Provider>
        </ChatKey.Provider>
      )}
      {/* Home shows its greeting and picture while the chat is still coming from the PC, not a bare spinner (KHA-55). */}
      {home && !asksOpen && !rows.length && (
        <Animated.View style={[s.homeEmpty, { top: header, bottom: composerH + lift }, greetingRise]} pointerEvents="box-none">{home.empty}</Animated.View>
      )}
      {unseen > 0 && !finding && (
        <Animated.View entering={softIn} exiting={softOut} style={[s.newPill, { bottom: composerH + lift + 10 }]}>
          <Pressable style={s.newPillGo} hitSlop={6} onPress={() => { haptic('selection'); setUnseen(0); toEnd(true) }}>
            <Icon name="arrow.down" size={13} color="#fff" />
            <Text style={s.newPillText}>{unseen} new {unseen === 1 ? 'message' : 'messages'}</Text>
          </Pressable>
          <Pressable style={s.newPillX} hitSlop={8} onPress={() => setUnseen(0)} accessibilityLabel="Dismiss">
            <Icon name="xmark" size={12} color="#fff" />
          </Pressable>
        </Animated.View>
      )}
      {/* Scrolled up: a round down arrow in the middle, just above the message box, jumps to the newest message.
          No fade: iOS draws Liquid Glass only when nothing above it changes opacity, so a fade-in from 0 left the
          button invisible while you scrolled up (Owner, 7 Dec 2026). It grows in instead (scale only). */}
      {away && !unseen && !finding && (
        <Animated.View entering={softPop} exiting={softShrink} style={[s.toBottomWrap, { bottom: composerH + lift + 10 }]}>
          <Pressable onPress={() => { haptic('selection'); toEnd(true) }} hitSlop={8} accessibilityRole="button" accessibilityLabel="Jump to the newest message">
            <Glass style={s.toBottom} interactive>
              <Icon name="arrow.down" size={17} color={colors.text} />
            </Glass>
          </Pressable>
        </Animated.View>
      )}
      {notice && (
        <View style={[s.notice, { bottom: composerH + lift + 6 }]}>
          <Icon name={hubDown || chat?.banner?.kind === 'offline' ? 'wifi.slash' : 'exclamationmark.triangle'} size={13} color={colors.warn} />
          <Text style={s.noticeText}>{notice}</Text>
        </View>
      )}
      {finding ? (
        <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom - 8 + lift }} style={[s.dock, lift ? { bottom: lift } : null]}>
          <View pointerEvents="none" style={[s.dock, edge.backdrop, { backgroundColor: colors.bg }]} />
          <Animated.View entering={softIn} exiting={softOut}
            style={[s.findRow, { paddingBottom: edge.paddingBottom }]} onLayout={(e) => setComposerH(e.nativeEvent.layout.height)}>
            <Glass style={s.findField} interactive>
              <Icon name="magnifyingglass" size={16} color={colors.text2} />
              <TextInput style={s.findInput} value={query} onChangeText={(t) => { setQuery(t); setHit(0) }} autoFocus={findTyping} placeholder="Find in Chat"
                placeholderTextColor={colors.text3} keyboardAppearance={colors.scheme} returnKeyType="search" autoCorrect={false}
                onSubmitEditing={() => setHit((h) => h + 1)} submitBehavior="submit" />
              {query.trim().length > 1 && <Text style={s.findCount}>{matches.length ? `${(hit % matches.length) + 1} of ${matches.length}` : 'None'}</Text>}
            </Glass>
            <GlassButton icon="chevron.up" label="Earlier match" size={size.dock} onPress={() => setHit((h) => h + 1)} />
            <GlassButton icon="xmark" label="Done" size={size.dock} onPress={closeFind} />
          </Animated.View>
        </KeyboardStickyView>
      ) : <Composer key={chatKey} bot={bot} chatKey={chatKey} onHeight={setComposerH} lift={lift} home={!!home} paused={!homeActive} />}

      {/* Floating glass header, as on Grok Bot: back, the bot (opens its profile), and a menu. */}
      {/* Messages fade out under the buttons instead of staying readable behind them (KHA-57): solid under the status
          bar, mostly covered by the buttons' bottom edge, clear a little below them. */}
      {/* In a bot's chat old messages are gone behind the bot and come back by the bottom of its name, no further down
          (Owner, 24 Dec 2026, KHA-157: they showed through and looked messy; 20 Dec: "too dark and taking so much of
          the screen" when the shade reached lower). */}
      {home ? (
        <LinearGradient colors={[colors.bg, colors.bg + 'f2', colors.bg + 'd9', colors.bg + '00']}
          locations={[0, insets.top / (header + 36), (header - 6) / (header + 36), 1]} style={[s.fade, { height: header + 36 }]} pointerEvents="none" />
      ) : (
        // Softly blurred too, more towards the top: each layer reaches less far down than the one before it.
        <>
          {/* Blurring is the most work to draw, so it waits until the chat has slid in and there is something to blur. */}
          {drawn && HEAD_BLUR.map((part) => (
            <BlurView key={part} intensity={HEAD_BLUR_STEP} tint={colors.scheme === 'dark' ? 'dark' : 'light'} style={[s.fade, { height: header * part }]} pointerEvents="none" />
          ))}
          <LinearGradient colors={[colors.bg, colors.bg + 'b3', colors.bg + '80', colors.bg + '00']}
            locations={[0, (heroTop + HERO_AVATAR * 0.6) / header, shade / header, 1]} style={[s.fade, { height: header }]} pointerEvents="none" />
        </>
      )}
      {olderExists && (pull > 0 || (home && !rows.length)) && (
        <View style={[s.pullHint, { top: header + 6 }]} pointerEvents="none">
          <Icon name={pull === 2 ? 'arrow.up' : 'arrow.down'} size={12} color={colors.text3} />
          <Text style={s.pullHintText}>{pull === 2 ? 'Release for earlier messages' : 'Pull down for earlier messages'}</Text>
        </View>
      )}
      {home ? <View style={[s.head, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">{home.header}</View> : (
      <View style={[s.head, { paddingTop: buttonTop }]} pointerEvents="box-none">
        <GlassButton icon="chevron.left" label="Back" onPress={() => (dock ? dock.onBack() : router.back())} />
        <View style={[s.headCenter, { top: heroTop }]} pointerEvents="box-none">
          <Pressable onPress={() => { haptic('selection'); router.push({ pathname: '/bot/[profile]', params: { profile } }) }} accessibilityRole="button" accessibilityLabel={`${bot.name}, view profile`}>
            {/* The bot, bigger, with its name under it; it acts out what it is doing and grows a little when you
                send (Owner, 18 Dec 2026, KHA-120). */}
            <View style={s.hero}>
              <View style={s.heroBot}><HeadBot key={chatKey} bot={bot} chatKey={chatKey} /></View>
              {/* The name on plain Liquid Glass, the same glass as the back and menu buttons (Owner, 20 Dec 2026: the
                  painted sheen and outline read as a grey card, not glass). */}
              <Glass style={s.namePill} interactive>
                <Text style={s.heroName} numberOfLines={1}>{thread ? thread.title : bot.name}</Text>
                {thread ? <Text style={s.heroSub} numberOfLines={1}>{bot.name}</Text> : null}
              </Glass>
            </View>
          </Pressable>
        </View>
        <GlassMenu icon="ellipsis" label="Chat actions" items={menu} />
      </View>
      )}
    </View>
  )
}

const Gap = ({ leadingItem, trailingItem }: { leadingItem?: Row; trailingItem?: Row }) => <View style={{ height: gapBetween(leadingItem, trailingItem) }} />

/** Opens at the newest message and keeps the message you read in place when rows go in above it. One object for
 *  the life of the app, and no autoscrollToBottomThreshold: following the bottom is the chat's own (onContentSize). */
const FROM_BOTTOM = { startRenderingFromBottom: true }

/** A fixed-height slot at the top of the chat with a small spinner while older messages come from the PC.
 *  Always there, so nothing above the reader changes height when it shows or hides. */
function OlderLoader({ busy }: { busy: boolean }) {
  const colors = useColors()
  return (
    <View style={{ height: 28, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel={busy ? 'Loading older messages' : undefined}>
      {busy ? <ActivityIndicator size="small" color={colors.text3} /> : null}
    </View>
  )
}

const streamed = new Set<string>()

/** Row kinds for FlashList's size guesses. A card, a picture or a long reply is several times taller than a short
 *  line; sharing one type made the guess for rows above wrong, so a fast scroll up into rows not yet measured made
 *  the list jump and flicker as their real heights came in. */
function rowType(r: Row): string {
  // An answer keeps the type it had while it was written, so growing past a size never draws it anew.
  if (r.kind === 'assistant' && r.streaming) streamed.add(r.id)
  if (streamed.has(r.id)) return 'assistant-live'
  if (r.kind !== 'assistant' && r.kind !== 'incoming' && r.kind !== 'user') return r.kind
  const text = r.text ?? ''
  const rich = /```|\.page\.(?:tsx|json)|\.(?:png|jpe?g|webp|gif|pdf|zip|docx?)\b/i.test(text) ||
    ('images' in r && !!r.images?.length) || ('attachments' in r && !!r.attachments?.length) || ('image' in r && !!r.image)
  return `${r.kind}${rich ? '-rich' : text.length > 700 ? '-long' : ''}`
}

const useStyles = themedStyles(colors => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  openingHome: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  listWrap: { flex: 1 },
  fade: { position: 'absolute', top: 0, left: 0, right: 0 },
  pullHint: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6 },
  pullHintText: { color: colors.text3, fontSize: 12, fontWeight: '500' },
  head: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: size.edge },
  headCenter: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, height: size.pill, borderRadius: size.pill / 2, paddingLeft: 7, paddingRight: 16, maxWidth: 220 },
  pillName: { color: colors.text, fontSize: 17, fontWeight: '600', flexShrink: 1 },
  pillText: { flexShrink: 1 },
  pillThread: { color: colors.text, fontSize: 15, fontWeight: '600' },
  pillSub: { color: colors.text3, fontSize: 12 },
  hero: { alignItems: 'center', maxWidth: 260 },
  // The bot sits above its name, lifted by a soft shadow.
  heroBot: { marginBottom: HERO_GAP, shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  namePill: { minHeight: HERO_NAME, paddingVertical: 6, paddingHorizontal: 14, borderRadius: HERO_NAME / 2,
    alignItems: 'center', justifyContent: 'center' },
  heroSub: { color: colors.text3, fontSize: 11.5, marginTop: 1, textAlign: 'center' },
  heroName: { color: colors.text, fontSize: 14, fontWeight: '600', textAlign: 'center', letterSpacing: 0.2 },
  found: { backgroundColor: 'rgba(245,165,36,0.14)', borderRadius: 24, margin: -4, padding: 4 },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  findRow: { flexDirection: 'row', alignItems: 'center', gap: size.gap, paddingHorizontal: size.edge, paddingTop: 8 },
  findField: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, height: size.dock, borderRadius: size.dock / 2, paddingHorizontal: 16 },
  findInput: { flex: 1, color: colors.text, fontSize: 16, height: size.dock },
  findCount: { color: colors.text3, fontSize: 14 },
  hello: { alignItems: 'center', gap: 6, marginTop: 120 },
  homeEmpty: { position: 'absolute', left: 0, right: 0, alignItems: 'center', justifyContent: 'center' },
  helloName: { color: colors.text, fontSize: 20, fontWeight: '600', marginTop: 6 },
  helloRole: { color: colors.text3, fontSize: 15, textAlign: 'center', paddingHorizontal: 40 },
  toBottomWrap: { position: 'absolute', alignSelf: 'center' },
  toBottom: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  newPill: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', height: 32, borderRadius: 16, backgroundColor: colors.actionBlue,
    shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  newPillGo: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 12, paddingRight: 4, height: '100%' },
  newPillText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  newPillX: { width: 30, height: '100%', alignItems: 'center', justifyContent: 'center' },
  notice: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 14, backgroundColor: colors.surface },
  noticeText: { color: colors.text2, fontSize: 13, flex: 1 },
}))

/** The chat as its own page (from the Bots list, a notification or a link). */
export default function Chat() {
  const { profile, find } = useLocalSearchParams<{ profile: string; find?: string }>()
  return <ChatView profile={profile} find={find} />
}

/** The bot at the top of the chat: acts out what it is doing, says hello when the chat opens, hops when it is done,
 *  and grows a little when you send (KHA-120). */
function HeadBot({ bot, chatKey }: { bot: Pick<Bot, 'color' | 'shape' | 'avatar'>; chatKey: string }) {
  const chat = useGroove((st) => st.chats[chatKey])
  const now = workMode(chat)
  const mode = useShownMode(now, true)
  // While its picture is on its way here from the list, this one waits (KHA-161).
  const slide = useContext(FlightX)
  const flying = useFlight((st) => st.flight?.key === chatKey)
  const wait = useAnimatedStyle(() => ({ opacity: flying && slide && slide.value !== 0 ? 0 : 1 }))
  return <Animated.View style={wait}><GrowOnWork up={isWorking(chat) || !!now} fromBottom><AnimatedAvatar bot={bot} size={HERO_AVATAR} mode={mode} dots={false} tight /></GrowOnWork></Animated.View>
}
