/** The rows of a chat transcript: message bubbles, step rows, meta lines, question cards, errors. */
import { createContext, memo, useCallback, useContext, type ComponentRef, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import Animated, { Easing, interpolate, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { softIn, softRise } from '../lib/soft'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import { Image } from 'expo-image'
import { useLayoutState } from '@shopify/flash-list'
import { LinearGradient } from 'expo-linear-gradient'
import * as Clipboard from 'expo-clipboard'
import { hub } from '../lib/hub'
import { DRAFT_SEND, messageKey, plain, splitBubbles, splitChoices, splitDraft, stepLine, stepText, timeLabel, type Draft } from '@shared/lib/chat'
import { useDayTick } from '../lib/dayTick'
import type { ApprovalItem, AssistantItem, Bot, IncomingItem, MetaItem, ToolItem, UserItem } from '@shared/types'
import { router } from 'expo-router'
import { useGroove } from '../lib/store'
import { questionBefore } from '../lib/tryAgain'
import { haptic } from '../lib/haptics'
import { accentFor, font, useColors, themedStyles } from '../theme'
import { Avatar } from './Avatar'
import { Icon } from './Icon'
import { WatchChip } from './WatchChip'
import { Breathing, WorkIndicator } from './WorkGlyph'
import type { WorkMode } from '@shared/lib/workMode'
import { DocIcon } from './DocIcon'
import { PageCard, ProductCarousel, RichCards } from './RichCards'
import { isPageFile } from '@shared/lib/page'
import { cardSnippet, foundItems, splitCards, type RichCard } from '@shared/lib/cards'
import { subscribeUploadTypes, uploadSize, uploadType, uploadTypesVersion } from '@shared/lib/uploadTypes'
import { Markdown, MineText } from './Markdown'
import { LinkCard } from './Links'
import { openFile, saveFile } from './openFile'
import { MessageMenu } from './MessageMenu'
import { freezeChat } from '../lib/chatFreeze'
import { standaloneLink } from '@shared/lib/links'
import { choiceText } from '@shared/lib/choiceText'
import { askStep, foldedQuestion, stepLabel } from '@shared/lib/askSteps'
import { agentBot, findBot } from '@shared/lib/agents'
import { baseName, fileKind, fileMissing, fileQuote, filesInText, fileSubtitle, shortPaths, withoutFileLines } from '@shared/lib/files'
import { revealDrag, revealEnd, useReveal } from './Reveal'
import { MessageSwipe, usePageSwipe } from '../lib/pageSwipe'
import { StreamedText } from './StreamedText'
import { workedFor } from '../lib/workRows'

/** New messages rise a little and fade in with a soft spring; history and Reduce Motion skip it. */

/**
 * Wraps one row of the chat list and tells the list again whenever the row's height changes after it was drawn (a
 * photo or card loading, a long message clamping, a step group opening). Without it the list could keep a row's
 * old height: the next message then drew on top of it and the chat stopped short of the last message, or a wide
 * empty gap stayed under it (Owner, 21 Dec 2026).
 */
export function RowSize({ children }: { children: ReactNode }) {
  const [, relayout] = useLayoutState(0)
  const height = useRef(0)
  return (
    <View onLayout={(e) => {
      const h = e.nativeEvent.layout.height
      const before = height.current
      height.current = h
      if (before > 0 && Math.abs(h - before) > 0.5) relayout((n) => n + 1)
    }}>
      {children}
    </View>
  )
}

/** A long message (a pasted prompt, a long reply) shows its first lines, then "Show more", as in Grok. */
const CLAMP = { mine: 600, theirs: 960 } // heights in points; shorter messages show in full (Owner, 5 Dec 2026)

/**
 * The chat list keeps a message steady while it opens or closes: opening keeps its first line where it was,
 * closing keeps the Show less button under the finger. Without it a very long message moved the list far away.
 */
export type KeepInPlace = (view: ComponentRef<typeof View>, open: boolean, toggle: () => void) => void
export const ClampAnchor = createContext<KeepInPlace | null>(null)
/** Keep a page's card only in its newest message, so an edited page refreshes in place (Owner, 27 Nov 2026). */
export const isPagePath = (p: string) => /\.page\.(tsx|jsx|json)$/i.test(p)
export const LatestPages = createContext<Map<string, string>>(new Map())
/** The chat the rows are in: a thread's key ("profile~id") inside a thread, so Reply quotes there (KHA-79). */
export const ChatKey = createContext<string | null>(null)

const STEP = 1600 // each Show more opens about this much more (some 60 lines), so one reply can't take over the chat

/** A rough height for a text before it draws, on the low side (46 characters and 22 points per line, a link's
 *  address not counted): a guess that runs high put "Show more" under a message that had nothing more. */
function guessHeight(text: string) {
  const shown = text.replace(/\]\([^)\s]*\)/g, ']').replace(/https?:\/\/\S{30,}/g, 'link')
  return shown.split('\n').reduce((h, line) => h + Math.max(1, Math.ceil(line.length / 46)) * 22, 0)
}

/**
 * Owner, 24 Nov: long messages still glitched and flickered, and drew over the messages under them. The clamp used
 * to decide from the text's measured height, so a long message first drew in full, then shrank, and inside the
 * clamped box iOS measured the text at the clipped height: the clamp let go, the text grew, it clamped again, round
 * and round. Now a clearly long text starts clamped from its first frame (estimated from its length), and the
 * measured height only ever grows, so the box settles once and the list measures it once.
 */
function Clamp({ max, fade, text, children }: { max: number; fade: string; text?: string; children: ReactNode }) {
  const colors = useColors()
  const s = useStyles()
  // useLayoutState, not useState: these change the message's height, and the chat list has to hear about it at once.
  // With plain state the list kept the old height of a long message that clamped or opened after it was measured,
  // so the next message drew on top of it (and the chat couldn't scroll to its end), or a wide empty gap stayed
  // under it (Owner, 21 Dec 2026).
  const [full, setFull] = useLayoutState(() => {
    const guess = text ? guessHeight(text) : 0
    return guess > max + 120 ? guess : 0
  })
  const [limit, setLimit] = useLayoutState(max)
  const box = useRef<ComponentRef<typeof View>>(null)
  const keep = useContext(ClampAnchor)
  // Only clamp when there is clearly more to show, not for a line or two over the limit.
  const over = full > max + 60
  const shut = over && limit + 60 < full
  const grown = over && limit > max
  const change = (next: number, opening: boolean) => {
    haptic('selection')
    if (keep && box.current) keep(box.current, opening, () => setLimit(next))
    else setLimit(next)
  }
  return (
    <View ref={box} collapsable={false}>
      <View style={shut ? { maxHeight: limit, overflow: 'hidden' } : null}>
        <View onLayout={(e) => { const h = Math.round(e.nativeEvent.layout.height); if (h > full + 1) setFull((f) => (h > f + 1 ? h : f)) }}>{children}</View>
        {shut && /^#[0-9a-f]{6}$/i.test(fade) && (
          <LinearGradient colors={[`${fade}00`, fade]} style={s.fade} pointerEvents="none" />
        )}
      </View>
      {over && (
        <View style={s.moreRow}>
          {shut && (
            <Pressable onPress={() => change(limit + STEP, true)} hitSlop={10} style={s.more}
              accessibilityRole="button" accessibilityLabel="Show more">
              <Text style={s.moreText}>Show more</Text>
              <Icon name="chevron.down" size={11} color={colors.text2} />
            </Pressable>
          )}
          {grown && (
            <Pressable onPress={() => change(max, false)} hitSlop={10} style={s.more}
              accessibilityRole="button" accessibilityLabel="Show less">
              <Text style={s.moreText}>Show less</Text>
              <Icon name="chevron.up" size={11} color={colors.text2} />
            </Pressable>
          )}
        </View>
      )}
    </View>
  )
}

/**
 * Swipe a message to the right to reply to it, or to the left to read the times of the messages. The pan lives on
 * the message only: it starts after a clear sideways drag on the bubble, a vertical move leaves the list scrolling,
 * and a swipe beside the messages moves between pages or closes the chat instead (Owner, 8 Dec 2026).
 */
const REPLY_AT = 60
function SwipeToReply({ mine, onReply, inline, children }: { mine: boolean; onReply: () => void; inline?: boolean; children: ReactNode }) {
  const colors = useColors()
  const s = useStyles()
  const x = useSharedValue(0)
  const armed = useSharedValue(false)
  // Which way this drag goes, set by its first move: 1 reply, -1 times.
  const dir = useSharedValue(0)
  const reveal = useReveal()
  const page = usePageSwipe()
  const tick = () => haptic('light')
  const pan = usePanGesture({
    activeOffsetX: reveal ? [-16, 16] : [-10000, 16],
    failOffsetY: [-10, 10],
    block: page ?? undefined,
    onUpdate: (e) => {
      'worklet'
      if (dir.value === 0) dir.value = e.translationX < 0 ? -1 : 1
      if (dir.value < 0) {
        if (reveal) revealDrag(reveal, e.translationX)
        return
      }
      const t = Math.max(0, e.translationX)
      x.value = t < REPLY_AT ? t : REPLY_AT + (t - REPLY_AT) * 0.2
      const over = t >= REPLY_AT
      if (over !== armed.value) {
        armed.value = over
        if (over) scheduleOnRN(tick)
      }
    },
    onFinalize: () => {
      'worklet'
      if (armed.value) scheduleOnRN(onReply)
      armed.value = false
      if (dir.value < 0 && reveal) revealEnd(reveal)
      dir.value = 0
      // Glides straight back to its place, no bounce (Owner, 2026-11-18).
      x.value = withTiming(0, { duration: 240, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System })
    },
  })
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }))
  const icon = useAnimatedStyle(() => ({
    opacity: interpolate(x.value, [12, REPLY_AT], [0, 1], 'clamp'),
    transform: [{ scale: interpolate(x.value, [12, REPLY_AT], [0.6, 1], 'clamp') }],
  }))
  return (
    <GestureDetector gesture={pan}>
      {/* Only as wide as the message, so a swipe in the empty space beside it does nothing. */}
      <View style={inline ? (mine ? s.swipeInlineMine : s.swipeInline) : [s.swipe, mine ? s.msgMine : s.msgTheirs, s.narrow]}>
        <Animated.View style={[s.swipeIcon, icon]} pointerEvents="none">
          <Icon name="arrowshape.turn.up.left" size={14} color={colors.text} />
        </Animated.View>
        {/* A wide table inside scrolls sideways first (SideScroll). */}
        <MessageSwipe.Provider value={pan}><Animated.View style={slide}>{children}</Animated.View></MessageSwipe.Provider>
      </View>
    </GestureDetector>
  )
}

/** An answer that arrives whole only fades in (KHA-154). */
const appear = softIn
const rise = softRise

export const Bubble = memo(function Bubble({ item, bot, enter }: { item: UserItem | AssistantItem | IncomingItem; bot: Bot; enter: boolean }) {
  const colors = useColors()
  const s = useStyles()
  const mine = item.kind === 'user'
  const accent = accentFor(colors, bot)
  // The real model + thinking that produced this reply (from the hub / Hermes, not app settings); shown only when held.
  const msgInfo = item.kind === 'assistant' && item.model
    ? `${item.model.includes('/') ? item.model.slice(item.model.lastIndexOf('/') + 1) : item.model} · ${item.thinking && item.thinking !== 'none' && item.thinking !== 'off' ? `${item.thinking} thinking` : 'no thinking'}`
    : undefined
  useSyncExternalStore(subscribeUploadTypes, uploadTypesVersion)
  const from = useGroove((s) => (item.kind === 'incoming' ? s.bots.find((b) => b.profile === item.from) : undefined))
    ?? (item.kind === 'incoming' ? agentBot(item.from) : undefined)
  // A long reply shows as a few consecutive bubbles (lists, tables and code stay whole), as on the PC.
  // A reply ending in a ```choices block offers its options as buttons under the bubbles (same rule as the PC).
  // An answer that was being written keeps writing until its last words are on screen, also after the PC is done.
  const arriving = item.kind === 'assistant' && !!item.streaming
  const [writing, setWriting] = useState(arriving)
  if (arriving && !writing) setWriting(true)
  const written = useCallback(() => setWriting(false), [])
  const streamingNow = item.kind === 'assistant' && (arriving || writing)
  // A line that only names a file is dropped from the text: the file shows as its card or picture below.
  // A ```draft block becomes the draft card with a Send button (same rule as the PC).
  // ```map, ```music and ```product blocks become cards under the message (shared lib/cards.ts).
  const { body, options, draft, cards } = useMemo(() => {
    if (mine) return { body: item.text, options: [] as string[], draft: null, cards: [] as RichCard[] }
    const split = splitChoices(item.text)
    const { body: rest, draft: found } = streamingNow ? { body: split.body, draft: null } : splitDraft(split.body)
    const rich = splitCards(rest)
    return { options: split.options, draft: found, cards: streamingNow ? [] : [...rich.cards, ...foundItems(rich.body, rich.cards)], body: streamingNow ? rich.body : withoutFileLines(rich.body) }
  }, [mine, item.text, streamingNow])
  const parts = useMemo(() => (mine ? (item.text ? [item.text] : []) : body.trim() ? splitBubbles(body) : []), [mine, item.text, body])
  // Links take the color of the bot that wrote them: the teammate's for a handoff reply.
  const link = accentFor(colors, from ?? bot).link
  const streaming = streamingNow
  // Files the user sent, then files a bot saved on the PC and named in its reply (same rule as the PC).
  // (a product card's photo path belongs to its card, not to a separate file card)
  const latestPages = useContext(LatestPages)
  const made = useMemo(() => {
    if (mine || streaming) return []
    // An edited page refreshes its one card instead of stacking a new card each version (C1).
    return filesInText(splitCards(item.text).body).filter((p) => !isPagePath(p) || latestPages.get(p.toLowerCase()) === item.id)
  }, [mine, streaming, item.text, latestPages, item.id])
  const files = [
    ...(mine ? item.attachments ?? [] : []).map((f) => ({ key: f.id, name: f.name, mime: f.mime, size: f.size, url: hub.media(f.url) })),
    ...made.map((path) => ({ key: path, name: baseName(path), mime: '', size: 0, url: hub.localFile(path) })),
  ]
  const pictures = [
    ...(mine ? item.images ?? [] : []).map((src) => ({ url: hub.media(src), name: baseName(src.split('?')[0] ?? '') || 'Photo.jpg' })),
    ...files.filter((f) => fileKind(f.name, f.mime) === 'image').map((f) => ({ url: f.url, name: f.name })),
  ]
  const docs = files.filter((f) => fileKind(f.name, f.mime) !== 'image')
  // Hold a bubble for the message menu; reactions and replies use the same key as the PC app.
  const profile = bot.profile
  const chatKey = useContext(ChatKey) ?? profile
  const key = useMemo(() => messageKey(mine ? 'user' : 'assistant', item.text), [mine, item.text])
  const reactions = useGroove((st) => st.reactions[profile]?.[key])
  const [held, setHeld] = useState<string | null>(null)
  const [heldFile, setHeldFile] = useState<{ url: string; name: string; mime?: string }>()
  // A long reply shows as several bubbles: Reply and swipe quote the bubble you touched, not all of them.
  const touched = useRef<string | null>(null)
  const reply = (part?: string | null) => {
    const name = mine ? 'You' : from?.name ?? bot.name
    useGroove.getState().setReply(chatKey, { key, name, snippet: shortPaths(plain(part ?? touched.current ?? item.text)).slice(0, 140) })
  }
  // Try again sends the question this answer belongs to once more, as a new message (KHA-161).
  const asked = held !== null && !mine ? questionBefore(useGroove.getState().chats[chatKey], item.id) : undefined
  const unread = () => {
    useGroove.getState().markUnread(profile)
    if (router.canGoBack()) router.back()
  }
  const counts = useMemo(() => {
    const map = new Map<string, { n: number; me: boolean }>()
    for (const r of reactions ?? []) {
      const c = map.get(r.emoji) ?? { n: 0, me: false }
      map.set(r.emoji, { n: c.n + 1, me: c.me || r.actor === 'user' })
    }
    return [...map]
  }, [reactions])
  // What you sent sits above your text; what a bot made sits under its reply, as on the PC.
  const attached = (pictures.length > 0 || docs.length > 0) && (
    <>
      {pictures.length > 0 && (
        <SwipeToReply inline mine={mine} onReply={() => { haptic('selection'); reply(pictures.length > 1 ? `\u{1F4F7} ${pictures.length} photos` : '\u{1F4F7} Photo') }}>
        <View style={s.pics}>
          {/* Up to three tiles, "+N" on the last; tapping one opens the viewer at that photo, where you swipe to the
              rest (Owner, 20 Dec 2026: the swiping belongs in the viewer, not in the chat). */}
          {pictures.slice(0, 3).map((pic, i, shown) => {
            const more = i === shown.length - 1 ? pictures.length - shown.length : 0
            return (
              <Pressable key={i} onPress={() => openFile({ ...pic, mime: 'image/*', list: pictures.map((p) => p.url), at: i })}
                onLongPress={() => { haptic('hold'); freezeChat(true); setHeldFile({ url: pic.url, name: pic.name || 'picture.jpg', mime: 'image/*' }); setHeld(item.text || '\u{1F4F7} Photo') }} delayLongPress={320}
                accessibilityRole="imagebutton" accessibilityLabel={more ? `Open photo and ${more} more` : 'Open photo'}>
                <Image source={{ uri: pic.url }} style={[s.pic, pictures.length === 1 ? s.picOne : pictures.length === 2 && s.picTwo]} contentFit="cover" transition={0} cachePolicy="memory-disk" recyclingKey={pic.url} />
                {more > 0 && <View style={s.picMore}><Text style={s.picMoreText}>+{more}</Text></View>}
                {!more && (
                  <Pressable onPress={() => { haptic('selection'); void saveFile({ url: pic.url, name: pic.name || 'picture.jpg' }) }} hitSlop={6}
                    style={({ pressed }) => [s.picSave, pressed && s.pressed]} accessibilityRole="button" accessibilityLabel="Save photo">
                    <Icon name="square.and.arrow.down" size={14} color="#fff" />
                  </Pressable>
                )}
              </Pressable>
            )
          })}
        </View>
        </SwipeToReply>
      )}
      {docs.filter((f) => isPageFile(f.name)).map((f) => (
        <SwipeToReply key={f.key} inline mine={mine} onReply={() => { haptic('selection'); reply(`\u{1F4C4} ${f.name}`) }}>
          <PageCard file={f} />
        </SwipeToReply>
      ))}
      {docs.filter((f) => !isPageFile(f.name)).map((f) => (
        <SwipeToReply key={f.key} inline mine={mine} onReply={() => { haptic('selection'); reply(`\u{1F4CE} ${f.name}`) }}>
        <View style={[s.fileRow, mine && s.fileRowMine]}>
          <Pressable onPress={() => openFile(f)} onLongPress={() => { haptic('hold'); freezeChat(true); setHeldFile(f); setHeld(item.text || `\u{1F4CE} ${f.name}`) }} delayLongPress={320}
            style={({ pressed }) => [s.file, pressed && s.pressed]} accessibilityRole="button" accessibilityLabel={`Open ${f.name}`}>
            <View style={[s.fileIcon, s.fileIconPdf]}><DocIcon name={f.name} mime={uploadType(f.url) ?? f.mime} size={32} /></View>
            <View style={s.fileText}>
              <Text style={s.fileName} numberOfLines={1}>{f.name}</Text>
              <FileSub url={f.url} text={fileSubtitle(f.name, uploadType(f.url) ?? f.mime, f.size || uploadSize(f.url))} />
            </View>
          </Pressable>
          <Pressable onPress={() => { haptic('selection'); void saveFile(f) }} hitSlop={8} style={({ pressed }) => [s.fileDl, pressed && s.pressed]}
            accessibilityRole="button" accessibilityLabel={`Download ${f.name}`}>
            <Icon name="square.and.arrow.down" size={15} color={colors.text2} />
          </Pressable>
        </View>
        </SwipeToReply>
      ))}
    </>
  )
  return (
    // Each piece swipes on its own: a text bubble quotes that text, a file quotes the file, photos quote the photos.
    <View style={[s.swipe, mine ? s.msgMine : s.msgTheirs, s.narrow]}>
    <Animated.View entering={!enter ? undefined : mine ? rise : streaming ? undefined : appear} style={[s.msg, mine ? s.msgMine : s.msgTheirs]}>
      {item.kind === 'incoming' && (
        <View style={s.fromRow}>
          {from && <Avatar bot={from} size={16} />}
          <Text style={s.fromName}>{from?.name ?? item.from}</Text>
        </View>
      )}
      {mine && item.reply && (
        <View style={s.quote}>
          <Text style={s.quoteName}>{item.reply.name}</Text>
          {fileQuote(item.reply.snippet) ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <DocIcon name={fileQuote(item.reply.snippet)!} size={18} />
              <Text style={s.quoteText} numberOfLines={1}>{fileQuote(item.reply.snippet)}</Text>
            </View>
          ) : <Text style={s.quoteText} numberOfLines={2}>{shortPaths(item.reply.snippet)}</Text>}
        </View>
      )}
      {mine && attached}
      {streaming ? <StreamedText id={item.id} text={body} ended={!arriving} linkColor={link} onDone={written} box={[s.bubble, s.theirs]} /> : parts.map((part, i) => {
        const card = mine ? null : standaloneLink(part)
        const swipe = () => { haptic('selection'); reply(part) }
        if (card) return <SwipeToReply key={i} inline mine={mine} onReply={swipe}><LinkCard {...card} color={link} /></SwipeToReply>
        return (
        <SwipeToReply key={i} inline mine={mine} onReply={swipe}>
        <Pressable onPressIn={() => { touched.current = part }} onLongPress={() => { haptic('hold'); freezeChat(true); setHeldFile(undefined); setHeld(part) }} delayLongPress={320}
          style={({ pressed }) => [s.bubble, mine ? [s.mine, { backgroundColor: accent.bubble }] : s.theirs, mine && item.pending && s.pending, pressed && s.pressed]}>
          <Clamp max={mine ? CLAMP.mine : CLAMP.theirs} fade={mine ? accent.bubble : colors.bubbleTop} text={part}>
            {mine ? <MineText text={part} style={s.mineText} color={accent.onBubble} /> : <Markdown text={part} linkColor={link} selectable={false} />}
          </Clamp>
        </Pressable>
        </SwipeToReply>
        )
      })}
      {/* Cards answer like messages: swipe one to reply to just that card (Owner, 2026-11-21 and 2026-12-04). */}
      {!mine && !streaming && cards.map((c, i) => {
        // A reply's products sit together in one sideways row (ChatGPT style), where the first product was;
        // long-press a product to reply to it, since a sideways swipe scrolls the row.
        if (c.kind === 'product') {
          if (cards.findIndex((x) => x.kind === 'product') !== i) return null
          const products = cards.filter((x): x is Extract<RichCard, { kind: 'product' }> => x.kind === 'product')
          return <ProductCarousel key={`card-${i}`} cards={products} onReply={(p) => reply(cardSnippet([p]))} />
        }
        return (
          <SwipeToReply key={`card-${i}`} inline mine={false} onReply={() => { haptic('selection'); reply(cardSnippet([c])) }}>
            <RichCards cards={[c]} />
          </SwipeToReply>
        )
      })}
      {!mine && !streaming && draft && (
        <SwipeToReply inline mine={false} onReply={() => { haptic('selection'); reply(`✏️ Draft${draft.to ? ` to ${draft.to}` : ''}: ${draft.text.slice(0, 80)}`) }}>
          <DraftCard profile={chatKey} itemId={item.id} draft={draft} />
        </SwipeToReply>
      )}
      {!mine && !streaming && options.length > 0 && <Choices profile={chatKey} itemId={item.id} options={options} />}
      {!mine && attached}
      {counts.length > 0 && (
        <View style={s.reacts}>
          {counts.map(([emoji, c]) => (
            <Pressable key={emoji} onPress={() => { haptic('selection'); void useGroove.getState().react(profile, key, emoji, plain(item.text).slice(0, 140)) }}
              style={[s.react, c.me && s.reactMe]} accessibilityLabel={`${emoji} ${c.n}${c.me ? ', tap to remove' : ''}`}>
              <Text style={s.reactEmoji}>{emoji}</Text>
              {c.n > 1 && <Text style={s.reactCount}>{c.n}</Text>}
            </Pressable>
          ))}
        </View>
      )}
      {mine && item.kind === 'user' && item.steered ? <Text style={s.steer}>Added to the answer in progress</Text> : null}
      {held !== null && (
        <MessageMenu open onClose={() => setHeld(null)} preview={held} text={item.text} file={heldFile} mine={mine} info={msgInfo}
          bubbleColor={mine ? accent.bubble : colors.bubbleTop} requestId={item.id}
          mineReactions={(reactions ?? []).filter((r) => r.actor === 'user').map((r) => r.emoji)}
          onReact={(emoji) => void useGroove.getState().react(profile, key, emoji, plain(item.text).slice(0, 140))}
          onReply={() => reply(held)} onUnread={unread} onAgain={asked ? () => useGroove.getState().send(chatKey, asked.text, asked.attachments) : undefined} profile={profile} msgKey={key} />
      )}
    </Animated.View>
    </View>
  )
})

/** A message the bot prepared for you to send. Send tells the bot to send it as shown; Copy takes the text. */
function DraftCard({ profile, itemId, draft }: { profile: string; itemId: string; draft: Draft }) {
  const s = useStyles()
  const sent = useGroove((st) => {
    const items = st.chats[profile]?.items ?? []
    const at = items.findIndex((i) => i.id === itemId)
    return at >= 0 && items.slice(at + 1).some((i) => i.kind === 'user' && i.text.trim() === DRAFT_SEND)
  })
  const kind = /whatsapp|sms|text|imessage|telegram|message/i.test(draft.via) ? 'Message' : draft.subject || /mail/i.test(draft.via) ? 'Email' : 'Draft'
  const line = (label: string, value: string, strong?: boolean) => value ? (
    <View style={s.draftLine}><Text style={s.draftLabel}>{label}</Text><Text style={[s.draftValue, strong && s.draftStrong]}>{value}</Text></View>
  ) : null
  return (
    <View style={s.draft}>
      <View style={s.draftHead}>
        <Text style={s.draftKind}>{kind} draft{draft.via ? ` · ${draft.via}` : ''}</Text>
        {line('To', draft.to)}
        {line('Cc', draft.cc)}
        {line('Subject', draft.subject, true)}
      </View>
      <Text style={s.draftText} selectable>{draft.text}</Text>
      <View style={s.draftActions}>
        <Pressable onPress={() => { void Clipboard.setStringAsync(draft.text); haptic('success') }} style={({ pressed }) => [s.draftBtn, pressed && s.pressed]}
          accessibilityRole="button" accessibilityLabel="Copy the draft">
          <Text style={s.draftBtnText}>Copy</Text>
        </Pressable>
        <Pressable disabled={sent} onPress={() => { haptic('selection'); useGroove.getState().send(profile, DRAFT_SEND) }}
          style={({ pressed }) => [s.draftBtn, s.draftSend, sent && s.pickOff, pressed && s.pressed]} accessibilityRole="button" accessibilityLabel="Send the draft">
          <Text style={[s.draftBtnText, s.draftSendText]}>{sent ? 'Sent to the bot' : 'Send'}</Text>
        </Pressable>
      </View>
    </View>
  )
}

/** Options a bot offered. Tapping one sends it as your reply; the card then shows what you picked. */
function Choices({ profile, itemId, options }: { profile: string; itemId: string; options: string[] }) {
  const colors = useColors()
  const s = useStyles()
  const chosen = useGroove((st) => {
    const items = st.chats[profile]?.items ?? []
    const at = items.findIndex((i) => i.id === itemId)
    if (at < 0) return undefined
    const next = items.slice(at + 1).find((i): i is UserItem => i.kind === 'user')
    return next ? next.text.trim() : undefined
  })
  return (
    <View style={s.picks} accessibilityRole="radiogroup" accessibilityLabel="Choose an option">
      {options.map((option, index) => {
        const picked = chosen !== undefined && chosen.toLowerCase() === option.toLowerCase()
        return (
          <Pressable key={option} disabled={chosen !== undefined} accessibilityRole="button" accessibilityState={{ selected: picked, disabled: chosen !== undefined }}
            onPress={() => { haptic('selection'); useGroove.getState().send(profile, option) }}
            style={({ pressed }) => [s.pick, picked && s.pickOn, chosen !== undefined && !picked && s.pickOff, pressed && s.pressed]}>
            <Text style={s.pickN}>{index + 1}</Text>
            <Text style={s.pickText}>{option}</Text>
            {picked && <Icon name="checkmark" size={14} color={colors.text} />}
          </Pressable>
        )
      })}
    </View>
  )
}

export function MetaLine({ item }: { item: MetaItem }) {
  const colors = useColors()
  const s = useStyles()
  const bots = useGroove((s) => s.bots)
  if (item.variant === 'time') return <TimeLabel ts={item.ts} text={item.text ?? ''} />
  if (item.variant === 'notice') return <Text style={s.notice}>{item.text}</Text>
  if (item.variant === 'route') return null
  if (item.variant === 'routine') {
    return (
      <View style={s.meta}>
        <Icon name="clock" size={13} color={colors.text3} />
        <Text style={s.metaText}>Created routine <Text style={s.metaStrong}>{(item.routines ?? []).join(' and ')}</Text></Text>
      </View>
    )
  }
  if (item.variant === 'relay-thread') {
    const other = item.bots?.[0] ?? ''
    const b = findBot(bots, other)
    const count = Math.max(1, item.count ?? 1)
    return (
      <Pressable style={({ pressed }) => [s.meta, s.relayRow, pressed && s.pressed]} hitSlop={6}
        onPress={() => { haptic('light'); router.push({ pathname: '/relay', params: { a: useGroove.getState().open, b: other, by: other } }) }}>
        <Text style={s.metaText}>{count} {count === 1 ? 'message' : 'messages'} with</Text>
        <View style={s.metaBot}>
          {b && <Avatar bot={b} size={16} />}
          <Text style={[s.metaStrong, b && { color: accentFor(colors, b).link }]}>{b?.name ?? other}</Text>
        </View>
        <Icon name="chevron.right" size={12} color={colors.text4} />
      </Pressable>
    )
  }
  // "Messaged X" / "Message from X", small and centered as on Grok Bot. It opens the conversation between the two
  // bots that this exchange belongs to: the one this bot started, or the one the other bot started.
  const other = item.bots?.[0] ?? ''
  const startedHere = item.variant === 'messaged' || item.relay === 'answer'
  return (
    <Pressable style={({ pressed }) => [s.meta, s.relayLine, pressed && s.pressed]} hitSlop={8} disabled={!other}
      accessibilityRole="button" accessibilityLabel={`Open the conversation with ${findBot(bots, other)?.name ?? other}`}
      onPress={() => {
        haptic('light')
        const me = useGroove.getState().open
        router.push({ pathname: '/relay', params: { a: me, b: other, by: startedHere ? me : other } })
      }}>
      <Text style={s.relayText}>{item.variant === 'messaged' ? 'Messaged' : 'Message from'}</Text>
      {(item.bots ?? []).map((p) => {
        const b = findBot(bots, p)
        return (
          <View key={p} style={s.metaBot}>
            {b && <Avatar bot={b} size={16} />}
            <Text style={s.relayName}>{b?.name ?? p}</Text>
          </View>
        )
      })}
    </Pressable>
  )
}

/** A file card's second line; says so when the bot named a file that isn't on the PC (shared check: fileMissing). */
function FileSub({ url, text }: { url: string; text: string }) {
  const colors = useColors()
  const s = useStyles()
  const [missing, setMissing] = useState(false)
  useEffect(() => { let live = true; void fileMissing(url).then((m) => live && setMissing(m)); return () => { live = false } }, [url])
  return <Text style={[s.fileSub, missing && { color: colors.danger }]} numberOfLines={1}>{missing ? 'Not found on the PC: the bot didn’t save it' : text}</Text>
}

// No layout or entering animation on rows the list draws while you scroll: FlashList mounts and recycles cells as
// you scroll up, and each mount replayed the animation, so the step rows flickered (Owner, 2026-11-21). The open
// state is tied to this group's id, because a recycled cell keeps its state and showed another group opened.
export function ToolRow({ tools: all, live, took }: { tools: ToolItem[]; live?: boolean; took?: number }) {
  const colors = useColors()
  const s = useStyles()
  // The bot's in-between lines ride along inside the menu but don't count as steps.
  const tools = all.filter((t) => t.name !== '__note')
  const group = all[0]?.id ?? ''
  const [openId, setOpenId] = useLayoutState<string | null>(null)
  const open = openId === group
  const setOpen = (next: boolean) => setOpenId(next ? group : null)
  // Seen live here: its first line then folds away in front of you, so the row it becomes fades in.
  const [sawLive] = useState(!!live)
  const failed = tools.filter((t) => t.status === 'error').length
  const last = tools.at(-1)
  // While the bot works, its latest line reads like an answer; when the answer comes it folds into the row below
  // with the steps, "Worked for 8s" (KHA-154; lib/workRows says which row is live).
  const line = live ? all.findLast((t) => t.name === '__note')?.label : undefined
  const count = `${tools.length} step${tools.length === 1 ? '' : 's'}`
  const label = live ? (last ? stepLine(last.name, last.args, last.label) : '')
    : `${took ? `Worked for ${workedFor(took)}` : tools.length ? count : 'Worked on it'}${failed ? ` · ${failed} failed` : ''}`
  if (!all.length) return null
  return (
    <View style={s.tools}>
      {line ? <View style={[s.bubble, s.theirs, s.liveLine]}><Markdown text={line} selectable={false} /></View> : null}
      {label ? (
        <Animated.View key={live ? 'live' : 'done'} entering={sawLive && !live ? softIn : undefined}>
        <Pressable onPress={() => { haptic('selection'); setOpen(!open) }} style={s.toolsHead} hitSlop={8}
          accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={label}>
          {live ? <Breathing style={s.toolsText}>{label}</Breathing> : <Text style={s.toolsText} numberOfLines={1}>{label}</Text>}
          <Icon name={open ? 'chevron.down' : 'chevron.right'} size={11} color={colors.text4} />
        </Pressable>
        </Animated.View>
      ) : null}
      {open && (
        <Animated.View entering={softIn} style={s.toolsBody}>
          {all.map((t) => t.name === '__note' ? (
            <Text key={t.id} style={[s.toolName, { paddingLeft: 19, color: colors.text3 }]}>{t.label}</Text>
          ) : (
            <View key={t.id} style={s.toolLine}>
              {t.status === 'running' ? <ActivityIndicator size="small" color={colors.text3} style={{ transform: [{ scale: 0.6 }] }} />
                : <Icon name={t.status === 'done' ? 'checkmark' : 'xmark'} size={11} color={t.status === 'done' ? colors.success : colors.danger} />}
              <Text style={s.toolName} numberOfLines={2}>{stepText(t)}</Text>
            </View>
          ))}
        </Animated.View>
      )}
    </View>
  )
}

/** A permission or a bot's question. A question takes a typed answer too, shows where it stands in its set ("2/4"),
 *  and folds to one line once answered while the next one is open, so one question is in view (KHA-88). */
export function ApprovalCard({ item, profile }: { item: ApprovalItem; profile: string }) {
  const colors = useColors()
  const s = useStyles()
  const answer = useGroove((st) => st.answer)
  const clarify = item.ask === 'clarify'
  const step = useGroove((st) => (clarify ? stepLabel(askStep(st.chats[profile]?.items ?? [], item.id)) : ''))
  const folded = useGroove((st) => clarify && foldedQuestion(st.chats[profile]?.items ?? [], item.id))
  const [typed, setTyped] = useState('')
  const [showCommand, setShowCommand] = useLayoutState(false)
  const settled = item.status !== 'open'
  const label = (c: string) => (c === 'once' ? 'Allow once' : c === 'always' ? 'Always allow' : c === 'deny' ? 'Deny' : c === 'session' ? 'Allow in this chat' : c)
  const said = item.answer ? (clarify ? choiceText(item.answer).label : label(item.answer)) : clarify && item.status === 'answered' ? 'Skipped' : item.status
  const reply = (value: string) => { haptic('selection'); void answer(profile, item.id, value) }
  const sendTyped = () => {
    const value = typed.trim()
    if (!value) return
    reply(value)
    setTyped('')
  }
  if (folded) {
    return (
      <View style={s.askFolded}>
        <Icon name="checkmark" size={11} color={colors.text3} />
        <Text style={s.askFoldedQ} numberOfLines={1}>{item.title}</Text>
        <Text style={s.askFoldedA} numberOfLines={1}>{said}</Text>
      </View>
    )
  }
  return (
    <Animated.View style={s.ask}>
      {!!step && <Text style={s.askStep} accessibilityLabel={`Question ${step.replace('/', ' of ')}`}>{step}</Text>}
      <Text style={s.askTitle}>{item.title}</Text>
      {!!item.detail && <Text style={s.askDetail} selectable>{item.detail}</Text>}
      {!!item.command && !settled && (
        <>
          <Pressable onPress={() => setShowCommand(!showCommand)} hitSlop={6} style={s.askShow}>
            <Icon name={showCommand ? 'chevron.up' : 'chevron.down'} size={11} color={colors.text2} />
            <Text style={s.askShowText}>{showCommand ? 'Hide the exact step' : 'Show the exact step'}</Text>
          </Pressable>
          {showCommand && <Text style={s.askCommand} selectable>{item.command}</Text>}
        </>
      )}
      {settled ? (
        <View style={s.askDone}>
          <Icon name={item.status === 'denied' ? 'xmark' : 'checkmark'} size={13} color={colors.text2} />
          <Text style={s.askDoneText}>{said}</Text>
        </View>
      ) : (
        <>
          {item.choices.length > 0 && (
            <View style={s.askChoices}>
              {item.choices.map((c) => {
                const text = clarify ? choiceText(c) : undefined
                return (
                  <Pressable key={c} onPress={() => reply(c)}
                    style={({ pressed }) => [s.choice, !!text?.note && s.choiceTall, c === 'deny' && s.choiceDeny, pressed && s.pressed]}>
                    <Text style={[s.choiceText, c === 'deny' && { color: colors.danger }]}>
                      {text ? text.label : label(c)}{text?.recommended ? <Text style={s.choiceNote}>  Recommended</Text> : null}
                    </Text>
                    {!!text?.note && <Text style={s.choiceNote}>{text.note}</Text>}
                  </Pressable>
                )
              })}
            </View>
          )}
          {clarify && (
            <View style={s.askType}>
              <TextInput style={s.askInput} value={typed} onChangeText={setTyped} onSubmitEditing={sendTyped} returnKeyType="send"
                placeholder={item.choices.length ? 'Or type your own answer' : 'Type your answer'} placeholderTextColor={colors.text4}
                keyboardAppearance={colors.scheme} accessibilityLabel="Your answer" />
              {typed.trim() ? (
                <Pressable onPress={sendTyped} hitSlop={8} style={s.askSend} accessibilityRole="button" accessibilityLabel="Send answer">
                  <Icon name="arrow.up" size={14} color={colors.bg} />
                </Pressable>
              ) : (
                <Pressable onPress={() => reply('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Skip this question">
                  <Text style={s.askSkip}>Skip</Text>
                </Pressable>
              )}
            </View>
          )}
        </>
      )}
    </Animated.View>
  )
}

export function ErrorLine({ text }: { text: string }) {
  const colors = useColors()
  const s = useStyles()
  return (
    <View style={s.error}>
      <Icon name="exclamationmark.triangle" size={13} color={colors.danger} />
      <Text style={s.errorText} selectable>{text}</Text>
    </View>
  )
}

/** "Thinking", "Browsing": what the bot is doing while a turn runs, with its own steps. */
export function StatusLine({ text, mode = 'thinking', todos, profile, quiet }: { text: string; mode?: WorkMode; todos?: { text: string; status: string }[]; profile?: string; quiet?: boolean }) {
  const colors = useColors()
  const s = useStyles()
  // Motion says what kind of work it is, with one short word; a long wait keeps its words (KHA-120). One line:
  // a status that wrapped changed the row's height and the list re-laid out under you (Owner, 22 Nov).
  const note = /^(Summarizing|Waiting)/.test(text) ? text : undefined
  // The bot itself acts it out at the top of the chat, once (KHA-157), so here it is only the word.
  return (
    <Animated.View entering={softIn} style={s.status}>
      {quiet && !note ? null : <View style={quiet && s.statusClear}><WorkIndicator mode={mode} note={note} /></View>}
      {profile ? <WatchChip profile={profile} /> : null}
      {(todos?.length ?? 0) > 2 && todos?.map((t, i) => {
        const done = /complete|done/.test(t.status)
        const active = /progress|active/.test(t.status)
        return (
          <View key={i} style={[s.step, quiet && !note && !i && s.statusClear]}>
            <View style={[s.stepMark, done && s.stepDone, active && s.stepActive]}>{done && <Icon name="checkmark" size={9} color={colors.bg} />}</View>
            <Text style={[s.stepText, done && { color: colors.text4 }]}>{t.text}</Text>
          </View>
        )
      })}
    </Animated.View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  steer: { alignSelf: 'flex-end', marginRight: 6, marginTop: 2, fontSize: 11, color: colors.text4 },
  // several pictures: one row of up to three tiles, "+N" on the last, as on the PC
  pics: { flexDirection: 'row', gap: 4, justifyContent: 'flex-end' },
  pic: { width: 96, height: 96, borderRadius: 14, backgroundColor: colors.surface2 },
  picTwo: { width: 132, height: 132 },
  picOne: { width: 220, height: 220, borderRadius: 18 },
  picSave: { position: 'absolute', top: 6, right: 6, width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  picMore: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  picMoreText: { color: '#fff', fontSize: 22, fontWeight: '600' },
  file: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 10, paddingRight: 14, height: 56, borderRadius: 18, backgroundColor: colors.surface2, maxWidth: 280, flexShrink: 1 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%' },
  fileRowMine: { flexDirection: 'row-reverse' },
  fileDl: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong },
  fileIconPdf: { backgroundColor: 'transparent' },
  fileIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.pressed, alignItems: 'center', justifyContent: 'center' },
  fileText: { flexShrink: 1, gap: 1 },
  fileName: { color: colors.text, fontSize: 15, fontWeight: '500' },
  fileSub: { color: colors.text3, fontSize: 12 },
  swipe: { maxWidth: '100%' },
  swipeInline: { alignSelf: 'flex-start', maxWidth: '100%' },
  swipeInlineMine: { alignSelf: 'flex-end', maxWidth: '100%' },
  msg: { gap: 4 },
  msgMine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  narrow: { maxWidth: '86%' },
  msgTheirs: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  // No overflow: 'hidden' here, so text is never cut off by the bubble's edge.
  bubble: { borderRadius: 20 },
  mine: { paddingHorizontal: 16, paddingVertical: 10 },
  mineText: { color: colors.text, fontFamily: font.text, fontSize: 17, lineHeight: 26 },
  // Answers without a box were tried for an evening and went back into bubbles (Owner, 24 Dec 2026, KHA-157).
  theirs: {
    backgroundColor: colors.bubbleTop, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.bubbleBorder,
    paddingHorizontal: 16, paddingVertical: 11,
  },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 56 },
  moreRow: { flexDirection: 'row', gap: 18 },
  more: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: 6 },
  moreText: { color: colors.text2, fontSize: 14, fontWeight: '600' },
  reacts: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: -2 },
  react: { flexDirection: 'row', alignItems: 'center', gap: 3, height: 26, paddingHorizontal: 8, borderRadius: 13, backgroundColor: colors.surface2,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.bubbleBorder },
  reactMe: { backgroundColor: colors.pressed, borderColor: colors.glassLine },
  reactEmoji: { fontSize: 14 },
  reactCount: { color: colors.text2, fontSize: 12, fontWeight: '600' },
  swipeIcon: { position: 'absolute', left: -2, top: '50%', marginTop: -14, width: 28, height: 28, borderRadius: 14,
    backgroundColor: colors.pressed, alignItems: 'center', justifyContent: 'center' },
  pending: { opacity: 0.72 },
  pressed: { opacity: 0.7 },
  fromRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 4 },
  fromName: { color: colors.text3, fontSize: 13, fontWeight: '500' },
  quote: { borderLeftWidth: 2, borderLeftColor: colors.lineStrong, paddingLeft: 8, marginBottom: 2 },
  quoteName: { color: colors.text2, fontSize: 12, fontWeight: '600' },
  quoteText: { color: colors.text3, fontSize: 13 },
  time: { alignSelf: 'center', color: colors.text4, fontSize: 12, fontWeight: '500', marginVertical: 6 },
  notice: { alignSelf: 'center', color: colors.text3, fontSize: 13, textAlign: 'center', paddingHorizontal: 24 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center', flexWrap: 'wrap', justifyContent: 'center' },
  metaText: { color: colors.text3, fontSize: 13 },
  metaStrong: { color: colors.text2, fontSize: 13, fontWeight: '600' },
  metaBot: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  relayLine: { paddingHorizontal: 10, paddingVertical: 4 },
  relayText: { color: colors.text3, fontSize: 14 },
  relayName: { color: colors.text2, fontSize: 14 },
  relayRow: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, backgroundColor: colors.subtle },
  tools: { alignSelf: 'flex-start', gap: 12 },
  liveLine: { alignSelf: 'flex-start', maxWidth: '86%' },
  toolsHead: { paddingLeft: 4, flexDirection: 'row', alignItems: 'center', gap: 6 },
  toolsText: { color: colors.text3, fontFamily: font.text, fontSize: 16, flexShrink: 1 },
  toolsBody: { gap: 6, paddingLeft: 4, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.lineStrong, marginLeft: 5 },
  toolLine: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 8 },
  toolName: { color: colors.text3, fontSize: 13, flexShrink: 1 },
  ask: { backgroundColor: colors.surface, borderRadius: 18, padding: 14, gap: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong },
  askTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  askDetail: { color: colors.text2, fontSize: 14, lineHeight: 20 },
  askShow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8, alignSelf: 'flex-start' },
  askShowText: { color: colors.text2, fontSize: 13 },
  askCommand: { marginTop: 6, padding: 8, borderRadius: 8, backgroundColor: colors.surface2, fontFamily: font.mono, fontSize: 11, lineHeight: 16, color: colors.code },
  askChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  choice: { backgroundColor: colors.surface2, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  choiceTall: { borderRadius: 14, gap: 2, maxWidth: '100%' },
  choiceNote: { color: colors.text3, fontSize: 12, fontWeight: '400' },
  askStep: { color: colors.text3, fontSize: 12, fontVariant: ['tabular-nums'] },
  askType: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  askInput: { flex: 1, minHeight: 36, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: colors.bg, color: colors.text, fontSize: 15,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong },
  askSend: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  askSkip: { color: colors.text3, fontSize: 14, paddingHorizontal: 4 },
  askFolded: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
  askFoldedQ: { color: colors.text3, fontSize: 13, flexShrink: 1 },
  askFoldedA: { color: colors.text2, fontSize: 13, maxWidth: '50%' },
  draft: { alignSelf: 'stretch', maxWidth: 460, marginTop: 2, borderRadius: 18, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.groupLine, overflow: 'hidden' },
  draftHead: { paddingHorizontal: 14, paddingTop: 12, paddingBottom: 10, gap: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.groupLine },
  draftKind: { color: colors.text3, fontSize: 12, fontWeight: '600' },
  draftLine: { flexDirection: 'row', gap: 8 },
  draftLabel: { width: 56, color: colors.text3, fontSize: 14 },
  draftValue: { flex: 1, color: colors.text, fontSize: 14 },
  draftStrong: { fontWeight: '600' },
  draftText: { paddingHorizontal: 14, paddingVertical: 12, color: colors.text, fontSize: 16, lineHeight: 22, fontFamily: font.text },
  draftActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingHorizontal: 12, paddingBottom: 12 },
  draftBtn: { height: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: colors.control, justifyContent: 'center' },
  draftBtnText: { color: colors.text, fontSize: 15, fontWeight: '500' },
  draftSend: { backgroundColor: colors.text },
  draftSendText: { color: colors.onPrimary },
  picks: { gap: 6, marginTop: 2, alignSelf: 'stretch', maxWidth: 420 },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong, backgroundColor: colors.surface },
  pickOn: { backgroundColor: colors.surface2 },
  pickOff: { opacity: 0.45 },
  pickN: { width: 20, color: colors.text3, fontSize: 13, fontWeight: '600', textAlign: 'center', fontVariant: ['tabular-nums'] },
  pickText: { flex: 1, color: colors.text, fontSize: 16, lineHeight: 21 },
  choiceDeny: { backgroundColor: 'rgba(255,92,99,0.12)' },
  choiceText: { color: colors.text, fontSize: 14, fontWeight: '500' },
  askDone: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  askDoneText: { color: colors.text2, fontSize: 14 },
  error: { flexDirection: 'row', gap: 6, alignItems: 'flex-start', paddingHorizontal: 4 },
  errorText: { color: colors.danger, fontSize: 14, flexShrink: 1 },
  status: { alignSelf: 'flex-start', gap: 6 },
  // Under an answer the row itself keeps no distance (gapBetween), so what it does show brings its own.
  statusClear: { marginTop: 12 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 4 },
  stepMark: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, borderColor: colors.text4, alignItems: 'center', justifyContent: 'center' },
  stepDone: { backgroundColor: colors.text3, borderColor: colors.text3 },
  stepActive: { borderColor: colors.text },
  stepText: { color: colors.text2, fontSize: 13, flexShrink: 1 },
}))

/** The label is worked out again when the day changes, not kept from when the chat loaded (KHA-62). */
function TimeLabel({ ts, text }: { ts?: number; text: string }) {
  const s = useStyles()
  useDayTick()
  return <Text style={s.time}>{ts ? timeLabel(ts) : text}</Text>
}
