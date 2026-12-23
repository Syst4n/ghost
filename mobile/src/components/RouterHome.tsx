/**
 * The router's front door on the iPhone (KHA-124, approved preview "1b-home-iphone", 18 Dec 2026): Beacon in the
 * middle of Threads asks "Who should I put to work?", with a few example tasks, the threads at work as cards, and one
 * message box. There is no bot picker: you tell the router what to do, or type @ to name a bot, and it opens the
 * routed thread. When two bots fit it asks with two buttons; a question about the team it answers itself, for free.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { KeyboardStickyView } from 'react-native-keyboard-controller'
import Animated, { FadeIn, FadeInDown, FadeOut, ReduceMotion } from 'react-native-reanimated'
import { homeBot } from '@shared/lib/home'
import type { RouterHome as RouterHomeView, RouterHomeInput, RouterSuggestion } from '@shared/lib/routerHome'
import { taskTitle, type BotTask } from '@shared/lib/tasks'
import type { Bot, Routine } from '@shared/types'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { atQuery, fillAt, firstName, routeAndStart, sendFeedback, startRouted, useRouter, type RouteDecision } from '../lib/router'
import { Avatar } from './Avatar'
import { Glass } from './Glass'
import { Icon } from './Icon'
import { PressScale } from './Motion'
import { Beacon } from './Beacon'
import { DockBackdrop } from './TabBar'
import { OptionalRecorder } from './Composer'
import { size, themedStyles, useColors } from '../theme'

/** What the router said back on this screen: a team answer, or two bots to choose between. */
export type RouterNote =
  | { kind: 'answer'; question: string; text: string }
  | { kind: 'ask'; question: string; text: string; options: { bot: string; name: string }[]; decision: RouteDecision; task: string }

const FIRE = '#ff8a3d'

/** Upcoming routines of every shown bot, for the front door (read again every 5 minutes while it is up). */
export function useRoutinesSoon(bots: Bot[], live: boolean): RouterHomeInput['routines'] {
  const [list, setList] = useState<RouterHomeInput['routines']>([])
  const profiles = bots.map((b) => b.profile).join(',')
  useEffect(() => {
    if (!live || !profiles) return
    let gone = false
    const read = () => void Promise.all(profiles.split(',').map((profile) =>
      hub.rest<{ routines?: Routine[] }>(`/api/routines?profile=${encodeURIComponent(profile)}`)
        .then((d) => (d.routines ?? []).map((routine) => ({ profile, routine }))).catch(() => [])))
      .then((rows) => { if (!gone) setList(rows.flat()) })
    read()
    const timer = setInterval(read, 5 * 60_000)
    return () => { gone = true; clearInterval(timer) }
  }, [profiles, live])
  return list
}

/** The time, a minute at a time: the headline and "in 12 min" stay true while the page is open. */
export function useMinute(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(t) }, [])
  return now
}

/** The big face, its name, a headline about what is going on, and what to tap next (Owner, 20 Dec 2026: suggestions
 *  "that i really do need to see instead of showing static options"; lib/routerHome.ts picks them). */
export function RouterHero({ bots, home, onSuggest, examples: showExamples = true }: {
  bots: Bot[]; home: RouterHomeView; onSuggest: (s: RouterSuggestion) => void; examples?: boolean
}) {
  const s = useStyles()
  const colors = useColors()
  const name = useRouter((st) => st.settings.name)
  const tint: Partial<Record<RouterSuggestion['tone'], string>> = { needs: colors.warn, failed: '#f0605d', answer: colors.success, reply: colors.success }
  return (
    <View style={s.hero}>
      <View style={s.face}><Beacon size={92} big glow label={name} /></View>
      <Text style={s.kicker}>{name.toUpperCase()}</Text>
      <Text style={s.ask} accessibilityRole="header" numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>{home.title}</Text>
      <Text style={s.sub} numberOfLines={2}>{home.sub ?? 'Give me a task, or type @ to name a bot.'}</Text>
      {showExamples && home.suggestions.length > 0 && <Animated.View style={s.examples} entering={FadeIn.duration(220).reduceMotion(ReduceMotion.System)}
        exiting={FadeOut.duration(160).reduceMotion(ReduceMotion.System)}>
        {home.suggestions.map((e) => {
          const bot = e.profile ? bots.find((b) => b.profile === e.profile) : undefined
          return (
            <Animated.View key={e.id} entering={FadeIn.duration(200).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(140).reduceMotion(ReduceMotion.System)}>
              <PressScale onPress={() => { haptic('selection'); onSuggest(e) }}
                accessibilityRole="button" accessibilityLabel={e.detail ? `${e.text}, ${e.detail}` : e.text}>
                <Glass interactive style={[s.example, e.detail ? s.exampleTall : null]}>
                  {bot ? <Avatar bot={bot} size={e.detail ? 30 : 22} /> : e.tone === 'routine' ? <Icon name="clock" size={16} color={colors.text3} /> : null}
                  <View style={{ flex: 1, gap: 1 }}>
                    <Text style={s.exampleText} numberOfLines={1}>{e.text}</Text>
                    {e.detail ? <Text style={[s.exampleDetail, tint[e.tone] ? { color: tint[e.tone] } : null]} numberOfLines={1}>{e.detail}</Text> : null}
                  </View>
                  {e.action.kind !== 'send' && <Icon name="chevron.right" size={12} color={colors.text4} />}
                </Glass>
              </PressScale>
            </Animated.View>
          )
        })}
      </Animated.View>}
    </View>
  )
}

/** What you asked the router, as your own chat bubble (Contributor, 19 Dec 2026: a tap on an example opens the chat, even
 *  one Beacon answers himself). */
export function RouterAsked({ text }: { text: string }) {
  const s = useStyles()
  return (
    <Animated.View entering={FadeInDown.duration(240).reduceMotion(ReduceMotion.System)} style={s.askedRow}>
      <View style={s.asked}><Text style={s.askedText}>{text}</Text></View>
    </Animated.View>
  )
}

/** Beacon working out who should take it: his face and three dots, until the thread opens or he answers. */
export function RouterThinking() {
  const s = useStyles()
  const colors = useColors()
  const name = useRouter((st) => st.settings.name)
  const [dots, setDots] = useState(1)
  useEffect(() => { const t = setInterval(() => setDots((d) => (d % 3) + 1), 380); return () => clearInterval(t) }, [])
  return (
    <Animated.View entering={FadeIn.delay(120).duration(200).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(120)} style={s.replyRow}>
      <View style={s.replyFace}><Beacon size={26} glance label={name} /></View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={s.replyName}>{name}</Text>
        <Text style={[s.replyText, { color: colors.text3 }]}>{`Finding the right bot${'.'.repeat(dots)}`}</Text>
      </View>
    </Animated.View>
  )
}

/** The router's own reply: a team answer (no bot woken) or "Atlas or Chef for this one?" with two buttons. */
export function RouterReply({ note, bots, onPick, onClose }: {
  note: RouterNote; bots: Bot[]; onPick: (bot: string) => void; onClose: () => void
}) {
  const s = useStyles()
  const colors = useColors()
  const name = useRouter((st) => st.settings.name)
  return (
    <Animated.View entering={FadeIn.duration(200).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(140)} style={s.replyRow}>
      <View style={s.replyFace}><Beacon size={26} label={name} /></View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={s.replyName}>{name}</Text>
        <Glass style={s.reply}>
          <Text style={s.replyText}>{note.text}</Text>
          {note.kind === 'ask' ? (
            <View style={s.pickRow}>
              {note.options.map((o) => {
                const bot = bots.find((b) => b.profile === o.bot)
                return (
                  <PressScale key={o.bot} style={s.pickBtn} onPress={() => { haptic('selection'); onPick(o.bot) }}
                    accessibilityRole="button" accessibilityLabel={`Give it to ${o.name}`}>
                    {bot && <Avatar bot={bot} size={22} />}
                    <Text style={s.pickText} numberOfLines={1}>{firstName(o.name)}</Text>
                  </PressScale>
                )
              })}
            </View>
          ) : <Text style={s.free}>answered from the team list · no bot woken · free</Text>}
        </Glass>
      </View>
      <Pressable onPress={onClose} hitSlop={10} style={s.replyClose} accessibilityRole="button" accessibilityLabel="Dismiss">
        <Icon name="xmark" size={11} color={colors.text3} />
      </Pressable>
    </Animated.View>
  )
}

/** A thread at work (or waiting on you) as a card under the router: "Rome flights in March · Atlas · comparing 3
 *  airlines · working". */
export function WorkCard({ task, bot, onOpen }: { task: BotTask; bot: Bot; onOpen: (key: string) => void }) {
  const s = useStyles()
  const colors = useColors()
  const waits = task.state === 'approval' || task.state === 'question'
  const what = task.live || (waits ? (task.state === 'approval' ? 'waits for your OK' : 'has a question') : 'on it')
  return (
    <PressScale onPress={() => { haptic('selection'); onOpen(task.chatKey) }}
      accessibilityRole="button" accessibilityLabel={`${taskTitle(task)}, ${bot.name}, ${waits ? 'needs you' : 'working'}`}>
      <Glass interactive style={s.work}>
        <Avatar bot={bot} size={36} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.workTitle} numberOfLines={1}>{taskTitle(task)}</Text>
          <Text style={s.workWhat} numberOfLines={1}>{bot.name} · {what}</Text>
        </View>
        <Text style={[s.workState, { color: waits ? colors.warn : colors.success }]}>{waits ? 'needs you' : 'working'}</Text>
      </Glass>
    </PressScale>
  )
}

/** "Tell me what to do…": the one message box. @ names fill in as you type ("@Co" shows Coach, Cody, Cora). */
export function RouterBox({ lift, bots, text, setText, onStarted, onNote, inputRef, onAsked, onFocusChange, sendRef }: {
  lift: number; bots: Bot[]; text: string; setText: (t: string) => void
  onStarted: (key: string) => void; onNote: (note: RouterNote | undefined) => void; inputRef?: React.RefObject<TextInputInstance | null>
  /** The words just sent, while the router works on them (undefined again when it's done or failed). */
  onAsked?: (text: string | undefined) => void
  onFocusChange?: (focused: boolean) => void
  /** Lets the page send an example straight away. */
  sendRef?: React.MutableRefObject<((text: string) => void) | null>
}) {
  const s = useStyles()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const routerName = useRouter((st) => st.settings.name)
  const home = homeBot(bots)?.profile ?? bots[0]?.profile ?? ''
  const [busy, setBusy] = useState(false)
  const [height, setHeight] = useState(64)
  const [recording, setRecording] = useState(false)
  const ownRef = useRef<TextInputInstance>(null)
  const box = inputRef ?? ownRef
  const query = atQuery(text)
  const matches = useMemo(() => {
    if (query === undefined) return []
    const q = query.toLowerCase()
    return bots.filter((b) => b.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || b.profile.startsWith(q)).slice(0, 8)
  }, [bots, query])
  const submit = async (words = text) => {
    const value = words.trim()
    if (!value || !home || busy) return
    setBusy(true)
    haptic('light')
    onNote(undefined)
    setText('')
    onAsked?.(value)
    try {
      const out = await routeAndStart(value, home, routerName)
      onAsked?.(undefined)
      if (out.kind === 'started') onStarted(out.key)
      else if (out.kind === 'answer') onNote({ kind: 'answer', question: value, text: out.text })
      else onNote({ kind: 'ask', question: value, text: out.text, options: out.options, decision: out.decision, task: out.task })
    } catch (e) {
      // Nothing is lost: the words go back in the box.
      onAsked?.(undefined)
      setText(value)
      Alert.alert(`${routerName} couldn't route that`, (e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => { if (sendRef) sendRef.current = (t: string) => { void submit(t) } })
  const typed = text.trim().length > 0
  return (
    <>
      <DockBackdrop height={lift + height - 8} />
      <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom - 8 + lift }} style={[s.dock, { bottom: lift }]}>
        <View style={[s.boxWrap, { paddingBottom: Math.max(insets.bottom, 10) }]} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
          {matches.length > 0 && (
            <Glass style={s.atMenu}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={s.atRow}>
                {matches.map((b) => (
                  <Pressable key={b.profile} onPress={() => { haptic('selection'); setText(fillAt(text, b.name)); box.current?.focus() }}
                    style={s.atItem} accessibilityRole="button" accessibilityLabel={`Name ${b.name}`}>
                    <Avatar bot={b} size={26} />
                    <View style={{ maxWidth: 120 }}>
                      <Text style={s.atName} numberOfLines={1}>{b.name}</Text>
                      {b.role ? <Text style={s.atJob} numberOfLines={1}>{b.role}</Text> : null}
                    </View>
                  </Pressable>
                ))}
              </ScrollView>
            </Glass>
          )}
          <Glass style={s.box} interactive>
            <TextInput ref={box} style={[s.input, recording && s.away]} value={text} onChangeText={setText}
              placeholder="Tell me what to do…" placeholderTextColor={colors.text4} multiline keyboardAppearance={colors.scheme}
              submitBehavior="newline" onFocus={() => onFocusChange?.(true)} onBlur={() => onFocusChange?.(false)} accessibilityLabel={`Give ${routerName} a task`} />
            {/* The mic stays beside Send once something is typed: speaking adds to the text (KHA-139). */}
            {OptionalRecorder && !busy && (
              <View style={recording ? s.recording : null}>
                <OptionalRecorder accent={colors.text} onActive={setRecording}
                  onText={(t) => { setRecording(false); setText(typed ? `${text.trimEnd()} ${t}` : t) }}
                  onSend={(t) => { setRecording(false); void submit(typed ? `${text.trim()} ${t}` : t) }} />
              </View>
            )}
            {!recording && (typed || busy || !OptionalRecorder) && (
              <Pressable onPress={() => void submit()} disabled={!typed || busy} hitSlop={10} accessibilityRole="button" accessibilityLabel="Send"
                style={[s.send, { backgroundColor: typed && !busy ? colors.text : colors.subtle }]}>
                <Icon name="arrow.up" size={16} color={typed && !busy ? colors.bg : colors.text4} />
              </Pressable>
            )}
          </Glass>
        </View>
      </KeyboardStickyView>
    </>
  )
}

/** When Owner picks one of the two bots the router offered. */
export async function pickOffered(note: Extract<RouterNote, { kind: 'ask' }>, bot: string, by: string): Promise<string> {
  sendFeedback('picked', bot)
  return startRouted({ profile: bot, task: note.task, tier: note.decision.tier, reason: 'you picked', by })
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  hero: { alignItems: 'center', paddingHorizontal: 20, paddingTop: 18 },
  face: { height: 176, justifyContent: 'center', marginBottom: 14 },
  kicker: { color: FIRE, fontSize: 13, fontWeight: '600', letterSpacing: 1.2 },
  ask: { color: colors.text, fontSize: 27, fontWeight: '700', marginTop: 8, textAlign: 'center' },
  sub: { color: colors.text3, fontSize: 15, marginTop: 8, textAlign: 'center' },
  examples: { alignSelf: 'stretch', gap: 9, marginTop: 20 },
  example: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 48, paddingHorizontal: 16, borderRadius: 24 },
  exampleText: { color: colors.text, fontSize: 16 },
  exampleTall: { minHeight: 58, paddingVertical: 8 },
  exampleDetail: { color: colors.text3, fontSize: 13 },
  askedRow: { alignItems: 'flex-end', marginHorizontal: 14, marginTop: 14 },
  asked: { maxWidth: '82%', backgroundColor: colors.control, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10 },
  askedText: { color: colors.text, fontSize: 16, lineHeight: 22 },
  replyRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginHorizontal: 14, marginTop: 18 },
  replyFace: { width: 30, alignItems: 'center', paddingTop: 16 },
  replyName: { color: colors.text2, fontSize: 13, fontWeight: '600' },
  reply: { borderRadius: 22, padding: 14, gap: 10 },
  replyText: { color: colors.text, fontSize: 16, lineHeight: 22 },
  free: { color: colors.text4, fontSize: 12 },
  replyClose: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.subtle, marginTop: 22 },
  pickRow: { flexDirection: 'row', gap: 8 },
  pickBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, height: 44, borderRadius: 14,
    backgroundColor: colors.control, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.groupLine },
  pickText: { color: colors.text, fontSize: 16, fontWeight: '500' },
  work: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 14, marginTop: 10, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 26 },
  workTitle: { color: colors.text, fontSize: 16, fontWeight: '500' },
  workWhat: { color: colors.text3, fontSize: 13 },
  workState: { fontSize: 14, fontWeight: '500' },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  boxWrap: { paddingHorizontal: size.edge, paddingTop: 8, gap: 8 },
  box: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, minHeight: size.dock, borderRadius: size.dock / 2, paddingLeft: 16, paddingRight: 6, paddingVertical: 6 },
  input: { flex: 1, color: colors.text, fontSize: 16, minHeight: 36, maxHeight: 120, paddingTop: 8, paddingBottom: 8 },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  away: { position: 'absolute', opacity: 0, width: 1, height: 1 },
  recording: { flex: 1, flexDirection: 'row' },
  atMenu: { borderRadius: 20, paddingVertical: 6 },
  atRow: { gap: 6, paddingHorizontal: 6 },
  atItem: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 10, borderRadius: 14, backgroundColor: colors.subtle },
  atName: { color: colors.text, fontSize: 15, fontWeight: '500' },
  atJob: { color: colors.text3, fontSize: 11 },
}))
