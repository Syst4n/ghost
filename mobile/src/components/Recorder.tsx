/**
 * Tap the mic to record: the same recorder as the Ghost Bot web app on a phone. While it listens the mic becomes the
 * send button, and the field shows a stop button, "Slide left to cancel", a live waveform and the time.
 * Or hold the mic: it records while you hold, sends when you let go, and a slide to the left cancels (KHA-52).
 * Stop puts the words in the message box to check first; Send (or a swipe up) writes it out and sends it.
 * The PC writes the words out with Whisper. Only loaded when the app build has the audio module (see Composer).
 */
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from 'expo-audio'
import Animated, { FadeIn, interpolateColor, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import { usePageSwipe } from '../lib/pageSwipe'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { composerFill, size as sizes, useColors, themedStyles } from '../theme'
import { Icon } from './Icon'

type Phase = 'idle' | 'recording' | 'writing'
type Finish = 'stop' | 'send' | 'cancel'


const BARS = 34

function Bar({ i, level }: { i: number; level: SharedValue<number> }) {
  const s = useStyles()
  // Same shape as the web waveform: each bar its own height, all moving with your voice.
  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: 0.22 + level.value * (0.3 + ((i * 7) % 13) / 16) }] }))
  return <Animated.View style={[s.bar, style]} />
}

/** The waveform's level (the dots move with your voice). Only mounted while recording, and on its own, so the recorder's 10-a-second
 *  updates redraw this one line instead of the whole message box (the mic felt jerky, 9 Dec 2026). */
function Live({ recorder, level }: { recorder: ReturnType<typeof useAudioRecorder>; level: SharedValue<number> }) {
  const state = useAudioRecorderState(recorder, 100)
  useEffect(() => {
    const db = state.metering ?? -60
    level.value = withTiming(Math.max(0, Math.min(1, (db + 50) / 50)), { duration: 120 })
  }, [state.metering, level])
  return null
}

export function Recorder({ onText, onSend, onActive, accent, startSignal = 0, paused = false, onHint }: {
  onText: (text: string) => void; onSend: (text: string) => void; onActive: (on: boolean) => void; accent: string
  /** Changing it starts recording, as a tap on the mic would (the widget's Speak button). */
  startSignal?: number
  /** The chat went off screen (another page, the app in the background): a recording stops and its words wait in
   *  the box, instead of recording on across pages (KHA-62). */
  paused?: boolean
  /** While the mic is held: what letting go does now, shown above the box ("Release to send" / "Release to cancel"). */
  onHint?: (hint: 'send' | 'cancel' | null) => void
}) {
  const colors = useColors()
  const s = useStyles()
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true })
  const [phase, setPhase] = useState<Phase>('idle')
  const live = useRef(true)
  useEffect(() => () => { live.current = false; onActive(false) }, [onActive])
  useEffect(() => onActive(phase !== 'idle'), [phase, onActive])
  // The message box makes room for the recorder in the same frame the recorder appears: told only after it drew,
  // the box first held the field and the recorder together and grew for a moment (9 Dec 2026).
  const phaseNow = useRef<Phase>('idle')
  const enter = (next: Phase) => { phaseNow.current = next; onActive(next !== 'idle'); setPhase(next) }
  useEffect(() => { phaseNow.current = phase }, [phase])

  const level = useSharedValue(0)

  // Held: started by holding the mic, sent when the finger lifts. `rec` lets the swipe's worklets know.
  const held = useRef(false)
  const rec = useSharedValue(0)
  const swiping = useRef(false)
  useEffect(() => { rec.value = phase === 'recording' ? 1 : 0 }, [phase, rec])
  // The recording look comes at once, with the haptic; the microphone gets ready behind it (it took a moment, so
  // the mic seemed to lag). Back to the mic if it can't record.
  const start = async () => {
    haptic('light')
    enter('recording')
    try {
      const perm = await requestRecordingPermissionsAsync()
      if (!perm.granted) {
        enter('idle')
        Alert.alert('Microphone is off', 'Allow the microphone for Ghost Bot in the iPhone Settings app.')
        return
      }
      hub.warmSpeech()
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
      await recorder.prepareToRecordAsync()
      recorder.record()
    } catch (e) {
      enter('idle')
      throw e
    }
  }
  useEffect(() => {
    if (!startSignal || phase !== 'idle') return
    void start().catch((e: Error) => Alert.alert('Could not record', e.message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startSignal])
  const finish = async (how: Finish) => {
    if (phase !== 'recording') return
    held.current = false
    await recorder.stop().catch(() => undefined)
    await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined)
    const uri = recorder.uri
    if (how === 'cancel' || !uri) { haptic('selection'); enter('idle'); return }
    setPhase('writing')
    try {
      const { text } = await hub.transcribe(uri)
      if (!live.current) return
      const words = text.trim()
      // Nothing heard: just back to the chat, no alert (Owner, 8 Dec 2026).
      if (!words) haptic('selection')
      else if (how === 'send') { haptic('light'); onSend(words) }
      else { haptic('success'); onText(words) }
    } catch (e) {
      Alert.alert('Could not write it out', (e as Error).message)
    } finally {
      if (live.current) enter('idle')
    }
  }
  const finishRef = useRef(finish)
  finishRef.current = finish
  const cancelSoon = () => void finishRef.current('cancel')
  const sendSoon = () => void finishRef.current('send')
  const swipeStarted = () => { swiping.current = true }
  // After a held recording's swipe: a slide left cancelled it; anything else sends it, as letting go does.
  const swipeEnded = (cancelled: boolean, up: boolean) => {
    swiping.current = false
    if (cancelled) cancelSoon()
    else if (up || held.current) sendSoon()
  }
  useEffect(() => { if (paused && phase === 'recording') void finishRef.current('stop') }, [paused, phase])
  // Swipe left to cancel, swipe up to send, as on the web app. A gesture-handler pan that wins over the page swipe:
  // the old touch responder lost to it, so a swipe left changed page instead of cancelling (Owner, 8 Dec 2026).
  const page = usePageSwipe()
  const drag = useSharedValue(0)
  // The mic itself, like ChatGPT's: it takes the finger the moment it lands (a gesture-handler pan that activates on touch,
  // so the page swipe and the box can't steal the touch; the old Pressable missed some presses, 9 Dec 2026).
  // A quick tap starts recording and the same button then sends; a hold records until you let go, and sliding left
  // while holding cancels.
  const holding = useSharedValue(0)
  const pressed = useSharedValue(0)
  const moved = useSharedValue({ x: 0, y: 0 })
  // Slid far enough left: the label turns to "Release to cancel" (with a tick), and letting go there cancels. No
  // quick swipe needed (Owner, 9 Dec 2026).
  const [armed, setArmed] = useState(false)
  const armedNow = useSharedValue(0)
  const arm = (on: boolean) => {
    if (on) haptic('selection')
    setArmed(on)
    if (held.current) onHint?.(on ? 'cancel' : 'send')
  }
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startRecording = () => void start().catch((e: Error) => { held.current = false; holding.value = 0; onHint?.(null); Alert.alert('Could not record', e.message) })
  // As in the Claude and ChatGPT apps (Owner's recordings, 9 Dec 2026): recording starts the moment the finger lands.
  // Let go quickly and it keeps recording hands-free (X, stop, send); keep holding and "Release to send" pops up
  // above the box, lift the finger above the box and it turns to "Release to cancel".
  const startedHere = useRef(false)
  const micDown = () => {
    if (phaseNow.current !== 'idle') { startedHere.current = false; return }
    startedHere.current = true
    startRecording()
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null
      if (phaseNow.current === 'idle') return
      held.current = true
      holding.value = 1
      onHint?.('send')
    }, HOLD_MS)
  }
  const micUp = (dx: number, dy: number, canceled: boolean) => {
    if (holdTimer.current) {
      // Let go before the hold: a tap. The recording just started goes on hands-free.
      clearTimeout(holdTimer.current)
      holdTimer.current = null
      return
    }
    if (held.current) {
      held.current = false
      holding.value = 0
      onHint?.(null)
      void finishRef.current(dy < -CANCEL_UP ? 'cancel' : 'send')
      return
    }
    // A tap on Send while recording hands-free.
    if (!startedHere.current && phaseNow.current === 'recording' && !canceled && Math.hypot(dx, dy) < TAP_SLOP) void finishRef.current('send')
  }
  useEffect(() => () => { if (holdTimer.current) clearTimeout(holdTimer.current) }, [])
  const micPan = usePanGesture({
    // Active a moment after the finger lands, without waiting for it to move (a still tap or hold counts too).
    activateAfterLongPress: 1,
    block: page ?? undefined,
    onActivate: () => {
      'worklet'
      pressed.value = withTiming(1, { duration: 90 })
      scheduleOnRN(micDown)
    },
    onUpdate: (e) => {
      'worklet'
      moved.value = { x: e.translationX, y: e.translationY }
      if (!holding.value) return
      const past = e.translationY < -CANCEL_UP ? 1 : 0
      if (past !== armedNow.value) { armedNow.value = past; scheduleOnRN(arm, past === 1) }
    },
    onFinalize: (e) => {
      'worklet'
      pressed.value = withTiming(0, { duration: 160 })
      drag.value = withTiming(0, { duration: 200, reduceMotion: ReduceMotion.System })
      const { x, y } = moved.value
      moved.value = { x: 0, y: 0 }
      if (armedNow.value) { armedNow.value = 0; scheduleOnRN(arm, false) }
      scheduleOnRN(micUp, x, y, e.canceled)
    },
  })
  // Send and cancel trade colours smoothly as the finger crosses the edge of the box.
  const armedV = useSharedValue(0)
  useEffect(() => { armedV.value = withTiming(armed ? 1 : 0, { duration: 160 }) }, [armed, armedV])
  const sendFill = composerFill(accent)
  const micScale = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - pressed.value * 0.08 }],
    backgroundColor: rec.value ? interpolateColor(armedV.value, [0, 1], [sendFill, colors.subtleSolid]) : 'transparent',
  }))
  const cancelFill = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(armedV.value, [0, 1], [colors.subtleSolid, colors.dangerSoft]),
  }))
  // Always on (only acting while recording), so a recording started by holding the mic gets the same finger's
  // slide: a gesture switched on mid-touch never saw it. The page swipe waits for it (block), and the main screen
  // also stops paging while a recording runs (the page still moved on the real phone, KHA-52).
  const pan = usePanGesture({
    activeOffsetX: [-8, 8],
    activeOffsetY: [-12, 12],
    block: page ?? undefined,
    onActivate: () => {
      'worklet'
      if (rec.value && !holding.value) scheduleOnRN(swipeStarted)
    },
    onUpdate: (e) => {
      'worklet'
      if (!rec.value || holding.value) return
      drag.value = Math.min(0, e.translationX)
      const past = e.translationX < -CANCEL_AT ? 1 : 0
      if (past !== armedNow.value) { armedNow.value = past; scheduleOnRN(arm, past === 1) }
    },
    onDeactivate: (e) => {
      'worklet'
      if (!rec.value || holding.value) return
      const cancelled = e.translationX < -CANCEL_AT && Math.abs(e.translationX) > Math.abs(e.translationY)
      const up = e.translationY < -48 && Math.abs(e.translationY) > Math.abs(e.translationX)
      scheduleOnRN(swipeEnded, cancelled, up)
    },
    onFinalize: () => {
      'worklet'
      if (armedNow.value && !holding.value) { armedNow.value = 0; scheduleOnRN(arm, false) }
      drag.value = withTiming(0, { duration: 200, reduceMotion: ReduceMotion.System })
    },
  })
  const idle = phase === 'idle'
  const writing = phase === 'writing'
  // Like the ChatGPT and Claude apps (Owner's screen recording, 9 Dec 2026): the mic turns into Send in the same
  // place, and the box becomes  X · waveform · stop · send. Held, it says "Release to send" above the box; slid left
  // it says "Release to cancel", the X turns red and Send greys out.
  const main = (
    <GestureDetector key="main" gesture={micPan}>
      <Animated.View hitSlop={idle ? 8 : 6} onAccessibilityTap={() => (idle ? startRecording() : void finish('send'))}
        style={[s.round, idle && s.gap, micScale]}
        accessible accessibilityRole="button" accessibilityLabel={idle ? 'Dictate' : 'Send recording'}>
        {idle
          ? <Icon name="mic" size={18} color={colors.composerIcon} />
          : writing
            ? <ActivityIndicator size="small" color={colors.onMedia} />
            : <Animated.View entering={appear}><Icon name="arrow.up" size={16} color={armed ? colors.composerIcon : colors.onMedia} /></Animated.View>}
      </Animated.View>
    </GestureDetector>
  )
  return (
    <GestureDetector gesture={pan}>
      <View style={idle ? s.idle : s.row}>
        {!idle && (
          <Animated.View entering={appear} style={[s.round, cancelFill]}><Pressable onPress={() => void finish('cancel')} disabled={writing} hitSlop={6}
            style={({ pressed }) => [s.round, pressed && s.pressed]} accessibilityLabel="Cancel recording">
            <Icon name="xmark" size={14} color={armed ? colors.danger : colors.composerIcon} />
          </Pressable></Animated.View>
        )}
        {!idle && (
          <Animated.View style={[s.wave, writing && { opacity: 0.5 }]} pointerEvents="none" entering={appear} accessibilityLabel={writing ? 'Transcribing' : undefined}>
            {Array.from({ length: BARS }, (_, i) => <Bar key={i} i={i} level={level} />)}
            {!writing && <Live recorder={recorder} level={level} />}
          </Animated.View>
        )}
        {!idle && (
          <Animated.View entering={appear}><Pressable onPress={() => void finish('stop')} disabled={writing} hitSlop={6}
            style={({ pressed }) => [s.round, s.plain, pressed && s.pressed]} accessibilityLabel="Stop and edit the text">
            <Icon name="stop.fill" size={12} color={colors.composerIcon} />
          </Pressable></Animated.View>
        )}
        {main}
      </View>
    </GestureDetector>
  )
}

/** The recording controls fade in instead of popping in. */
const appear = FadeIn.duration(160).reduceMotion(ReduceMotion.System)
/** How far left a swipe goes before letting go cancels the recording. */
const CANCEL_AT = 70
/** Held: the finger this far above where it landed is out of the box, and letting go there cancels. */
const CANCEL_UP = 44
/** A tap may wander this far (points) and still count as a tap. */
const TAP_SLOP = 24
/** Holding the mic this long records until you let go. */
const HOLD_MS = 300

const useStyles = themedStyles(colors => StyleSheet.create({
  round: { width: sizes.inner, height: sizes.inner, borderRadius: sizes.inner / 2, alignItems: 'center', justifyContent: 'center' },
  plain: { backgroundColor: colors.subtleSolid },
  gap: { marginLeft: 8 },
  pressed: { transform: [{ scale: 0.94 }] },
  row: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9 },
  idle: { flexDirection: 'row' },
  wave: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 28, overflow: 'hidden', paddingHorizontal: 4 },
  bar: { width: 2.5, height: 14, borderRadius: 1.25, backgroundColor: colors.text2 },
}))
