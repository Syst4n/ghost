/**
 * A bot's own browser (or the whole PC), live on the iPhone, laid out like Grok's computer view: the picture in
 * the middle, I'm done and the keyboard at the bottom, help and more in the header.
 * Tap = click, hold = right click, drag = scroll the page, pinch = zoom (a drag then moves around the zoomed
 * picture). The keyboard button types straight into the page as you type (a code from Messages fills in by
 * itself). The hub stops the stream after 2.5 minutes without a tap, and leaving the app stops it at once;
 * Continue picks it up. I'm done gives the browser back and tells the bot to carry on.
 */
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type GestureResponderEvent } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { router, useLocalSearchParams } from 'expo-router'
import * as Clipboard from 'expo-clipboard'
import {
  pagePoint, tabName, TAKEOVER_DONE, takeoverPath, takeoverWhere, TakeoverLink, typedAddress, typedDiff,
  type TakeoverKey, type TakeoverMode, type TakeoverTab,
} from '@shared/lib/takeover'
import { latestPicture, sameSize } from '@shared/lib/latestPicture'
import { hub } from '../lib/hub'
import { answerCard } from '../lib/cardAnswer'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { GlassButton } from '../components/GlassButton'
import { GlassMenu } from '../components/GlassMenu'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icon'
import { LivePicture } from '../components/LivePicture'
import { font, useColors, themedStyles } from '../theme'

const KEYS: { key: TakeoverKey; label: string }[] = [{ key: 'Enter', label: 'Enter' }, { key: 'Backspace', label: 'Delete' }, { key: 'Tab', label: 'Tab' }]
const HOLD_MS = 550
const WATCH_RETRY_MS = 3000
const TOOLBAR = 46 // the browser toolbar and its gap, there only while taking over
const TAB_ROW = 44 // the row of tabs and its gap
const SCROLL_MS = 16 // one scroll step per screen refresh; the hub adds up what the page can't keep up with
const GLIDE = 0.95 // how much speed a flicked page keeps each step

export default function Takeover() {
  const colors = useColors()
  const s = useStyles()
  const params = useLocalSearchParams<{ profile: string; card?: string; chat?: string; mode?: string; site?: string; watch?: string }>()
  const { profile, card } = params
  const bot = useGroove((s) => s.bots.find((b) => b.profile === profile))
  const insets = useSafeAreaInsets()
  const [mode, setMode] = useState<TakeoverMode>(params.mode === 'desktop' ? 'desktop' : 'browser')
  // Watch (KHA-114): look only, the bot keeps working; Take over switches to a normal take-over.
  const [watching, setWatching] = useState(params.watch === '1')
  const [addr, setAddr] = useState('')
  const [addrEditing, setAddrEditing] = useState(false)
  // Only the picture's size lives in this screen; the picture itself redraws alone (LivePicture).
  const [frame, setFrame] = useState<{ w: number; h: number } | null>(null)
  const [picture] = useState(latestPicture)
  const [tabs, setTabs] = useState<{ list: TakeoverTab[]; current: string; browser: string }>({ list: [], current: '', browser: '' })
  const [state, setState] = useState<'connecting' | 'open' | 'closed'>('connecting')
  const [paused, setPaused] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [help, setHelp] = useState(false)
  const [typing, setTyping] = useState(false)
  const [buf, setBuf] = useState('')
  const [zoomed, setZoomed] = useState(false)
  const win = useWindowDimensions()
  // The viewing area, computed from the window and safe-area (so it's right on the first frame and after rotation,
  // not whatever a mid-animation onLayout happened to report — Owner, 28 Nov 2026: the PC/browser view showed small
  // in a corner until the keyboard forced a relayout). The header ~56 and the bottom bar ~70 are fixed.
  // Browser mode also has the back/reload/close toolbar (~44 + its gap) below the header.
  const chrome = 126 + (mode === 'browser' && !watching ? 54 + TAB_ROW : 0)
  const guess = { w: win.width, h: Math.max(240, win.height - insets.top - insets.bottom - chrome) }
  // The real area once laid out (it differs from the guess when the toolbar or the keyboard changes the layout).
  const [box, setBox] = useState<{ w: number; h: number } | null>(null)
  const area = box ?? guess
  const link = useRef<TakeoverLink | null>(null)
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const drag = useRef({ x: 0, y: 0, lastY: 0, moved: false, sent: 0, at: 0, speed: 0 })
  const glide = useRef(0)
  const live = useRef({ state, mode, watching, area })
  live.current = { state, mode, watching, area }

  const say = (text: string) => { setNote(text); setTimeout(() => setNote((n) => (n === text ? '' : n)), 3500) }

  const connect = (m: TakeoverMode = live.current.mode) => {
    link.current?.close()
    setPaused('')
    setError('')
    const l = new TakeoverLink(hub.socket(takeoverPath(profile, m, params.card, params.site, live.current.watching, live.current.area)), {
      message: (msg) => {
        if (msg.type === 'frame') {
          picture.put({ uri: `data:image/jpeg;base64,${msg.data}`, n: msg.n })
          setFrame((before) => sameSize(before, { w: msg.w, h: msg.h }))
          setError('')
        }
        else if (msg.type === 'tabs') setTabs({ list: msg.tabs, current: msg.current, browser: msg.browser ?? '' })
        else if (msg.type === 'clipboard') {
          if (msg.text) { void Clipboard.setStringAsync(msg.text); haptic('success'); say('Copied to your iPhone.') }
          else say('Nothing is selected on the page. Select some text first.')
        } else if (msg.type === 'idle') setPaused(msg.text)
        else if (msg.type === 'error' || (msg.type === 'info' && live.current.watching)) setError(msg.text)
      },
      state: setState,
    })
    link.current = l
    l.open()
  }

  useEffect(() => {
    connect()
    // Leaving the app stops the stream at once (nothing streams to a phone in a pocket); coming back picks it up.
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') { link.current?.close(); setPaused('Paused while Ghost Bot was in the background.') }
      else if (next === 'active' && !link.current?.closedOnPurpose && live.current.state !== 'open') connect()
    })
    return () => { sub.remove(); link.current?.finish() }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile])

  // Watching: the bot opens and closes its browser between steps (and closes it when its turn ends), so a closed view
  // looks again every few seconds by itself instead of sitting on "isn't open" with Try again (Owner, 18 Dec 2026).
  useEffect(() => {
    if (!watching || state !== 'closed' || paused) return
    const t = setTimeout(() => connect(), WATCH_RETRY_MS)
    return () => clearTimeout(t)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching, state, paused])

  // The area changes with the toolbar and the keyboard: the page follows, like in Safari.
  useEffect(() => {
    if (state !== 'open' || watching || mode !== 'browser') return
    const t = setTimeout(() => link.current?.send({ t: 'size', w: area.w, h: area.h }), 120)
    return () => clearTimeout(t)
  }, [state, watching, mode, area.w, area.h])

  // A new picture size or area starts at zoom 1, on a fresh scroll view.
  const zoomKey = `${mode}-${frame?.w ?? 0}x${frame?.h ?? 0}-${Math.round(area.w)}x${Math.round(area.h)}`
  useEffect(() => { setZoomed(false) }, [zoomKey])
  useEffect(() => { link.current?.send({ t: 'zoom', on: zoomed }) }, [zoomed, state])
  useEffect(() => () => cancelAnimationFrame(glide.current), [])

  const switchMode = (m: TakeoverMode) => {
    haptic('selection')
    setMode(m)
    setFrame(null)
    setTabs({ list: [], current: '', browser: '' })
    setZoomed(false)
    connect(m)
  }

  // The picture fits the computed area, so it fills the width and centres from the first frame.
  const shown = frame ? (() => {
    const scale = Math.min(area.w / frame.w, area.h / frame.h)
    return { w: frame.w * scale, h: frame.h * scale }
  })() : null

  const point = (e: GestureResponderEvent) => pagePoint(e.nativeEvent.locationX, e.nativeEvent.locationY, shown?.w ?? 0, shown?.h ?? 0)
  const send = (msg: Parameters<TakeoverLink['send']>[0]) => link.current?.send(msg)

  // A flick keeps scrolling and slows down, as on any phone.
  const startGlide = (at: { x: number; y: number }, speed: number) => {
    let v = speed * SCROLL_MS
    const step = () => {
      if (Math.abs(v) < 0.5) return
      send({ t: 'wheel', ...at, dy: v })
      v *= GLIDE
      glide.current = requestAnimationFrame(step)
    }
    step()
  }

  const finish = (tellBot: boolean) => {
    link.current?.finish()
    if (tellBot && card) {
      useGroove.setState((st) => ({ signins: st.signins.map((c) => (c.id === card ? { ...c, done: 'done' as const } : c)) }))
      void hub.rest('/api/signins/done', { id: card, how: 'done' }).catch(() => {})
      void answerCard({ profile, chat: params.chat }, TAKEOVER_DONE)
      haptic('success')
    }
    router.back()
  }

  // I'm done. Opened from the live picture, it hands the browser back and keeps watching, as on the Mac: leaving the
  // screen looked like the browser had closed (KHA-151).
  const done = () => {
    if (card || params.watch !== '1') { finish(Boolean(card)); return }
    link.current?.finish()
    haptic('success')
    input.current?.blur()
    live.current = { ...live.current, watching: true }
    setWatching(true)
    setMode('browser')
    setFrame(null)
    connect('browser')
  }

  // Typing as you go: each change in the hidden field goes to the page (new letters, or Backspaces).
  // Compared with the last text that came in, not the last one drawn: fast typing or autofill sends several at once.
  const typed = useRef('')
  const setText = (text: string) => { typed.current = text; setBuf(text) }
  const onType = (next: string) => {
    const d = typedDiff(typed.current, next)
    for (let i = 0; i < d.back; i++) send({ t: 'key', key: 'Backspace' })
    if (d.text) send({ t: 'text', text: d.text })
    setText(next.length > 200 ? '' : next)
  }
  const openKeyboard = () => {
    haptic('selection')
    if (typing) { input.current?.blur(); return }
    setText('')
    setTyping(true)
    setTimeout(() => input.current?.focus(), 30)
  }
  const paste = async () => {
    const text = await Clipboard.getStringAsync()
    if (!text) { say('Your iPhone clipboard is empty.'); return }
    send({ t: 'text', text })
    haptic('success')
    say('Pasted into the page.')
  }

  const page = tabs.list.find((t) => t.id === tabs.current)
  const name = bot?.name ?? 'Bot'
  const nextTab = () => {
    const i = tabs.list.findIndex((t) => t.id === tabs.current)
    const next = tabs.list[(i + 1) % tabs.list.length]
    if (next) send({ t: 'tab', id: next.id })
  }
  const at = `${tabs.list.findIndex((t) => t.id === tabs.current) + 1} of ${tabs.list.length}`
  const where = mode === 'desktop' && tabs.list.length > 1 ? `Whole PC · screen ${at}` : takeoverWhere(tabs.browser, page?.url, mode)
  const takeOver = () => {
    haptic('selection')
    live.current = { ...live.current, watching: false, area: { w: area.w, h: area.h - TOOLBAR - TAB_ROW } }
    setWatching(false)
    setFrame(null)
    connect()
  }
  const menu = watching ? [{ id: 'leave', label: 'Stop watching', icon: 'xmark' as const, onPress: () => finish(false) }] : [
    // Back/Reload/Close live in the browser toolbar below the header now (Owner, 28 Nov 2026), so they're not repeated here.
    ...(tabs.list.length > 1 ? [{ id: 'next', label: `${mode === 'desktop' ? 'Next screen' : 'Next page'} (${at})`, icon: 'square.on.square' as const, onPress: nextTab }] : []),
    mode === 'browser'
      ? { id: 'pc', label: 'Show the whole PC', icon: 'desktopcomputer' as const, onPress: () => switchMode('desktop') }
      : { id: 'browser', label: `Show ${name}'s browser`, icon: 'globe' as const, onPress: () => switchMode('browser') },
    { id: 'leave', label: 'Close without telling the bot', icon: 'xmark' as const, onPress: () => finish(false) },
  ]

  return (
    <KeyboardAvoidingView behavior="padding" style={[s.screen, { paddingTop: insets.top + 4 }]}>
      <View style={s.head}>
        <GlassButton icon="chevron.left" label="Back to the chat" onPress={() => finish(false)} />
        <View style={s.who}>
          {bot ? <Avatar bot={bot} size={30} /> : null}
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={1}>{name}</Text>
            <Text style={s.where} numberOfLines={1}>{where}</Text>
          </View>
        </View>
        <GlassButton icon="questionmark" label="How this works" onPress={() => { haptic('selection'); setHelp((h) => !h) }} />
        <GlassMenu icon="ellipsis" label="More" items={menu} />
      </View>

      {mode === 'browser' && !watching ? (
        <View style={s.toolbar}>
          <Pressable style={s.toolBtn} accessibilityRole="button" accessibilityLabel="Back"
            onPress={() => { haptic('light'); send({ t: 'back' }) }}>
            <Icon name="chevron.left" size={16} color={colors.text} />
          </Pressable>
          <Pressable style={s.toolBtn} accessibilityRole="button" accessibilityLabel="Reload"
            onPress={() => { haptic('light'); send({ t: 'reload' }) }}>
            <Icon name="arrow.clockwise" size={16} color={colors.text} />
          </Pressable>
          <View style={s.addr}>
            {/* Shows where the page is; tap to type an address and Go opens it (Owner, Dec 2026). */}
            <TextInput style={s.addrText} value={addrEditing ? addr : takeoverWhere(tabs.browser, page?.url, mode)}
              onFocus={() => { setAddr(page?.url ?? ''); setAddrEditing(true) }} onBlur={() => setAddrEditing(false)}
              onChangeText={setAddr} selectTextOnFocus autoCapitalize="none" autoCorrect={false} keyboardType="url"
              returnKeyType="go" placeholder="Type a web address" placeholderTextColor={colors.text4} accessibilityLabel="Address"
              onSubmitEditing={() => {
                const url = typedAddress(addr)
                if (url) { haptic('light'); send({ t: 'go', url }) }
                setAddrEditing(false)
              }} />
          </View>
          <Pressable style={s.toolBtn} accessibilityRole="button" accessibilityLabel={`Close ${name}'s page`}
            onPress={() => { haptic('light'); send({ t: 'closeTab' }); finish(false) }}>
            <Icon name="xmark" size={16} color={colors.text} />
          </Pressable>
        </View>
      ) : null}

      {/* Every tab that is open, like a browser on a computer: tap one to go there, its x closes it (Owner, 27 Dec 2026). */}
      {mode === 'browser' && !watching ? (
        <View style={s.tabRow}>
          <ScrollView horizontal style={s.tabScroll} showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs} keyboardShouldPersistTaps="handled">
            {tabs.list.map((t) => {
              const on = t.id === tabs.current
              return (
                <View key={t.id} style={[s.tab, on && s.tabOn]}>
                  <Pressable style={s.tabText} onPress={() => { haptic('selection'); if (!on) send({ t: 'tab', id: t.id }) }} hitSlop={{ top: 6, bottom: 6 }}
                    accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={tabName(t)}>
                    <Text style={[s.tabName, on && s.tabNameOn]} numberOfLines={1}>{tabName(t)}</Text>
                  </Pressable>
                  <Pressable style={s.tabX} onPress={() => { haptic('light'); send({ t: 'shutTab', id: t.id }) }} hitSlop={{ top: 6, bottom: 6, right: 4 }}
                    accessibilityRole="button" accessibilityLabel={`Close ${tabName(t)}`}>
                    <Icon name="xmark" size={10} color={colors.text3} />
                  </Pressable>
                </View>
              )
            })}
          </ScrollView>
          <Pressable style={s.toolBtn} accessibilityRole="button" accessibilityLabel="New tab" onPress={() => { haptic('light'); send({ t: 'newTab' }) }}>
            <Icon name="plus" size={15} color={colors.text} />
          </Pressable>
        </View>
      ) : null}

      <View style={s.area} onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout
        if (width > 0 && height > 0 && (!box || Math.abs(box.w - width) > 1 || Math.abs(box.h - height) > 1)) setBox({ w: width, h: height })
      }}>
        {frame && shown ? (
          // A fixed box the size of the area, the picture centred in it. centerContent plus a growing box placed the
          // picture off-centre, low and to the right (Owner, 4 Dec 2026); a new picture size or area starts at zoom 1.
          <ScrollView key={zoomKey} style={StyleSheet.absoluteFill}
            contentContainerStyle={[s.zoomBox, { width: area.w, height: area.h }]}
            minimumZoomScale={1} maximumZoomScale={5} bouncesZoom bounces={false}
            scrollEnabled={zoomed} showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}
            scrollEventThrottle={32} onScroll={(e) => { const z = (e.nativeEvent.zoomScale ?? 1) > 1.02; if (z !== zoomed) setZoomed(z) }}>
            <View style={{ width: shown.w, height: shown.h }}
              onStartShouldSetResponder={() => !watching}
              onResponderGrant={(e) => {
                cancelAnimationFrame(glide.current)
                drag.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, lastY: e.nativeEvent.pageY, moved: false, sent: 0, at: Date.now(), speed: 0 }
              }}
              onResponderMove={(e) => {
                const d = drag.current
                if (Math.abs(e.nativeEvent.pageY - d.y) > 8 || Math.abs(e.nativeEvent.pageX - d.x) > 8) d.moved = true
                if (!d.moved || zoomed || Date.now() - d.sent < SCROLL_MS) return
                // Drag down to see what's above, as on any phone: the page scrolls the other way from the finger.
                const dy = (d.lastY - e.nativeEvent.pageY) * (frame.h / shown.h)
                d.lastY = e.nativeEvent.pageY
                const took = Math.max(SCROLL_MS, Math.min(100, Date.now() - (d.sent || Date.now() - SCROLL_MS)))
                d.speed = d.speed * 0.4 + (dy / took) * 0.6
                d.sent = Date.now()
                send({ t: 'wheel', ...point(e), dy })
              }}
              onResponderRelease={(e) => {
                if (drag.current.moved) {
                  if (!zoomed && Date.now() - drag.current.sent < 60) startGlide(point(e), drag.current.speed)
                  return
                }
                const right = Date.now() - drag.current.at > HOLD_MS
                haptic(right ? 'hold' : 'light')
                send({ t: 'click', ...point(e), ...(right ? { button: 'right' as const } : {}) })
              }}>
              <LivePicture from={picture} w={shown.w} h={shown.h} label={`${name}'s screen`} seen={(n) => send({ t: 'ack', n })} />
            </View>
          </ScrollView>
        ) : (
          <View style={s.wait}>
            {state === 'connecting' || watching ? <ActivityIndicator color={colors.text2} /> : null}
            <Text style={s.waitText}>{watching && (state === 'closed' || !!error)
              ? `${name} isn't in its browser right now. It shows here as soon as ${name} opens a page.`
              : error || (state === 'closed' ? 'The connection closed.' : mode === 'desktop' ? 'Opening the PC\'s screen…' : `Opening ${name}'s browser…`)}</Text>
            {state === 'closed' && !paused && !watching && (
              <Pressable onPress={() => connect()} style={s.chip} accessibilityRole="button"><Text style={s.chipText}>Try again</Text></Pressable>
            )}
          </View>
        )}
        {paused ? (
          <View style={s.cover}>
            <Text style={s.coverTitle}>Paused</Text>
            <Text style={s.coverText}>{paused}{watching ? '' : ` ${name} still waits for you for a few minutes.`}</Text>
            <Pressable onPress={() => { haptic('selection'); connect() }} style={[s.pill, s.pillLight]} accessibilityRole="button">
              <Text style={s.pillDark}>Continue</Text>
            </Pressable>
          </View>
        ) : null}
        {help ? (
          <Pressable style={s.help} onPress={() => setHelp(false)} accessibilityRole="button" accessibilityLabel="Close help">
            <Text style={s.helpTitle}>How this works</Text>
            <Text style={s.helpText}>
              Tap to click, hold for a right click, drag to scroll the page. Pinch to zoom in; while zoomed, drag to move around.{'\n'}
              The keyboard button types straight into the page as you type. Paste from Phone types what you copied on this iPhone; Copy to Phone copies the text selected on the page.{'\n'}
              {mode === 'desktop' ? 'This is your whole PC. Every bot waits with its mouse and keyboard while you\'re here, but can still look at the screen.' : `${name}'s browser runs on your PC without a window, so it only shows up here.`}{'\n'}
              After 2.5 minutes without a tap this pauses, so it doesn't keep streaming.
            </Text>
          </Pressable>
        ) : null}
      </View>

      {error && frame ? <Text style={s.note}>{error}</Text> : note ? <Text style={s.noteCalm}>{note}</Text> : null}

      {typing && (
        <View style={s.keys}>
          {KEYS.map((k) => (
            <Pressable key={k.key} onPress={() => { haptic('light'); send({ t: 'key', key: k.key }); if (k.key === 'Enter') setText('') }}
              style={({ pressed }) => [s.chip, pressed && s.pressed]} accessibilityRole="button">
              <Text style={s.chipText}>{k.label}</Text>
            </Pressable>
          ))}
          <Text style={s.typingHint} numberOfLines={1}>Typing into the page</Text>
        </View>
      )}
      <TextInput ref={input} style={s.hidden} value={buf} onChangeText={onType} caretHidden
        onKeyPress={(e) => { if (e.nativeEvent.key === 'Backspace' && !typed.current) send({ t: 'key', key: 'Backspace' }) }}
        onSubmitEditing={() => { send({ t: 'key', key: 'Enter' }); setText('') }} blurOnSubmit={false} returnKeyType="go"
        onBlur={() => setTyping(false)} keyboardAppearance={colors.scheme} autoCapitalize="none" autoCorrect={false} spellCheck={false}
        textContentType="oneTimeCode" autoComplete="off" importantForAutofill="no" accessibilityLabel="Type into the page" />

      {/* KeyboardAvoidingView owns its bottom padding. Keep the footer inset on the row itself. */}
      {watching ? (
        <View style={[s.bottom, { paddingBottom: Math.max(insets.bottom + 12, 24) }]}>
          <Text style={s.watchHint} numberOfLines={1}>Watching. {name} keeps working.</Text>
          <Pressable onPress={takeOver} style={({ pressed }) => [s.pill, s.pillLight, pressed && s.pressed]} accessibilityRole="button">
            <Text style={s.pillDark}>Take over</Text>
          </Pressable>
        </View>
      ) : (
      <View style={[s.bottom, { paddingBottom: typing ? 8 : Math.max(insets.bottom + 12, 24) }]}>
        <GlassMenu icon="doc.on.clipboard" label="Clipboard" items={[
          { id: 'paste', label: 'Paste from Phone', icon: 'doc.on.clipboard', onPress: () => void paste() },
          { id: 'copy', label: 'Copy to Phone', icon: 'doc.on.doc', onPress: () => send({ t: 'copy' }) },
        ]} />
        <Pressable onPress={done} style={({ pressed }) => [s.pill, s.pillLight, s.done, pressed && s.pressed]} accessibilityRole="button">
          <Text style={s.pillDark}>I'm done</Text>
        </Pressable>
        <GlassButton icon={typing ? 'keyboard.chevron.compact.down' : 'keyboard'} label={typing ? 'Hide the keyboard' : 'Type'} onPress={openKeyboard} />
      </View>
      )}
    </KeyboardAvoidingView>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  who: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 2 },
  name: { color: colors.text, fontSize: 16, fontFamily: font.semibold, fontWeight: '600' },
  where: { color: colors.text3, fontSize: 12 },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  toolBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface2 },
  addr: { flex: 1, height: 36, borderRadius: 18, paddingHorizontal: 14, justifyContent: 'center', backgroundColor: colors.surface2 },
  addrText: { color: colors.text2, fontSize: 13, padding: 0 },
  tabRow: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 34, paddingRight: 12 },
  tabScroll: { flex: 1 },
  tabs: { alignItems: 'center', gap: 6, paddingLeft: 12, paddingRight: 4 },
  tab: { flexDirection: 'row', alignItems: 'center', height: 32, maxWidth: 170, borderRadius: 16, paddingLeft: 12, backgroundColor: colors.surface },
  tabOn: { backgroundColor: colors.surface2 },
  tabText: { flexShrink: 1, height: 32, justifyContent: 'center' },
  tabName: { color: colors.text3, fontSize: 13 },
  tabNameOn: { color: colors.text, fontWeight: '500' },
  tabX: { width: 30, height: 32, alignItems: 'center', justifyContent: 'center' },
  area: { flex: 1, overflow: 'hidden', backgroundColor: '#000' },
  zoomBox: { alignItems: 'center', justifyContent: 'center' },
  wait: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  waitText: { color: colors.mediaMuted, fontSize: 15, textAlign: 'center' },
  cover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.72)', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 28 },
  coverTitle: { color: colors.onMedia, fontSize: 20, fontFamily: font.semibold, fontWeight: '600' },
  coverText: { color: colors.mediaMuted, fontSize: 15, lineHeight: 21, textAlign: 'center' },
  help: { position: 'absolute', top: 8, left: 12, right: 12, padding: 16, gap: 6, borderRadius: 18, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.controlStrong },
  helpTitle: { color: colors.text, fontSize: 16, fontFamily: font.semibold, fontWeight: '600' },
  helpText: { color: colors.text2, fontSize: 14, lineHeight: 21 },
  note: { color: colors.warn, fontSize: 13, paddingHorizontal: 16, textAlign: 'center' },
  noteCalm: { color: colors.text2, fontSize: 13, paddingHorizontal: 16, textAlign: 'center' },
  keys: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16 },
  typingHint: { flex: 1, color: colors.text4, fontSize: 12, textAlign: 'right' },
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0, left: -10, bottom: 0 },
  bottom: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 },
  done: { flex: 1 },
  watchHint: { flex: 1, color: colors.text3, fontSize: 14 },
  pill: { height: 44, borderRadius: 22, paddingHorizontal: 22, alignItems: 'center', justifyContent: 'center' },
  pillLight: { backgroundColor: colors.text },
  pillDark: { color: colors.onPrimary, fontSize: 16, fontFamily: font.semibold, fontWeight: '600' },
  chip: { height: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: colors.control, justifyContent: 'center' },
  chipText: { color: colors.text, fontSize: 15, fontFamily: font.medium, fontWeight: '500' },
  pressed: { opacity: 0.7 },
}))
