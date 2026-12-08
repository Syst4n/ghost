/**
 * Tap the mic to record: the same recorder as the Ghost Bot web app on a phone. While it listens the mic becomes the
 * send button, and the field shows a stop button, "Swipe left to cancel", a live waveform and the time.
 * Stop puts the words in the message box to check first; Send (or a swipe up) writes it out and sends it.
 * The PC writes the words out with Whisper. Only loaded when the app build has the audio module (see Composer).
 */
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from 'expo-audio'
import Animated, { FadeIn, interpolate, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import { usePageSwipe } from '../lib/pageSwipe'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { composerFill, size as sizes, useColors, themedStyles } from '../theme'
import { Icon } from './Icon'

type Phase = 'idle' | 'recording' | 'writing'
type Finish = 'stop' | 'send' | 'cancel'

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const BARS = 24

function Bar({ i, level }: { i: number; level: SharedValue<number> }) {
  const s = useStyles()
  // Same shape as the web waveform: each bar its own height, all moving with your voice.
  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: 0.15 + level.value * (0.25 + ((i * 7) % 13) / 16) }] }))
  return <Animated.View style={[s.bar, style]} />
}

export function Recorder({ onText, onSend, onActive, accent, startSignal = 0 }: {
  onText: (text: string) => void; onSend: (text: string) => void; onActive: (on: boolean) => void; accent: string
  /** Changing it starts recording, as a tap on the mic would (the widget's Speak button). */
  startSignal?: number
}) {
  const colors = useColors()
  const s = useStyles()
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true })
  const state = useAudioRecorderState(recorder, 100)
  const [phase, setPhase] = useState<Phase>('idle')
  const live = useRef(true)
  useEffect(() => () => { live.current = false; onActive(false) }, [onActive])
  useEffect(() => onActive(phase !== 'idle'), [phase, onActive])

  const level = useSharedValue(0)
  useEffect(() => {
    const db = state.metering ?? -60
    level.value = withTiming(Math.max(0, Math.min(1, (db + 50) / 50)), { duration: 100 })
  }, [state.metering, level])

  const start = async () => {
    const perm = await requestRecordingPermissionsAsync()
    if (!perm.granted) {
      Alert.alert('Microphone is off', 'Allow the microphone for Ghost Bot in the iPhone Settings app.')
      return
    }
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
    await recorder.prepareToRecordAsync()
    recorder.record()
    haptic('light')
    setPhase('recording')
  }
  useEffect(() => {
    if (!startSignal || phase !== 'idle') return
    void start().catch((e: Error) => Alert.alert('Could not record', e.message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startSignal])
  const finish = async (how: Finish) => {
    if (phase !== 'recording') return
    await recorder.stop().catch(() => undefined)
    await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined)
    const uri = recorder.uri
    if (how === 'cancel' || !uri) { haptic('selection'); setPhase('idle'); return }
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
      if (live.current) setPhase('idle')
    }
  }
  const finishRef = useRef(finish)
  finishRef.current = finish
  const cancelSoon = () => void finishRef.current('cancel')
  const sendSoon = () => void finishRef.current('send')
  // Swipe left to cancel, swipe up to send, as on the web app. A gesture-handler pan that wins over the page swipe:
  // the old touch responder lost to it, so a swipe left changed page instead of cancelling (Owner, 8 Dec 2026).
  const page = usePageSwipe()
  const drag = useSharedValue(0)
  const pan = usePanGesture({
    enabled: phase === 'recording',
    activeOffsetX: [-10, 10],
    activeOffsetY: [-12, 12],
    block: page ?? undefined,
    onUpdate: (e) => {
      'worklet'
      drag.value = Math.min(0, e.translationX)
    },
    onDeactivate: (e) => {
      'worklet'
      if (e.translationX < -CANCEL_AT && Math.abs(e.translationX) > Math.abs(e.translationY)) scheduleOnRN(cancelSoon)
      else if (e.translationY < -48 && Math.abs(e.translationY) > Math.abs(e.translationX)) scheduleOnRN(sendSoon)
    },
    onFinalize: () => {
      'worklet'
      drag.value = withTiming(0, { duration: 200, reduceMotion: ReduceMotion.System })
    },
  })
  // "Swipe left to cancel" follows the finger and fades as it nears the point where letting go cancels.
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateX: drag.value }],
    opacity: interpolate(drag.value, [-CANCEL_AT, 0], [0.35, 1], 'clamp'),
  }))

  const idle = phase === 'idle'
  const writing = phase === 'writing'
  // The mic turns into Send in the same place when recording starts, instead of leaving (Owner, 8 Dec 2026); the
  // stop button, "Swipe left to cancel", the waveform and the time open to its left.
  const main = (
    <Pressable key="main" disabled={writing} hitSlop={idle ? 8 : 6}
      onPress={idle ? () => void start().catch((e: Error) => Alert.alert('Could not record', e.message)) : () => void finish('send')}
      style={({ pressed }) => [s.round, idle ? s.gap : { backgroundColor: composerFill(accent) }, writing && { opacity: 0.5 }, pressed && s.pressed]}
      accessibilityRole="button" accessibilityLabel={idle ? 'Dictate' : 'Send recording'}>
      {idle
        ? <Icon name="mic" size={18} color={colors.composerIcon} />
        : <Animated.View entering={FadeIn.duration(140).reduceMotion(ReduceMotion.System)}><Icon name="arrow.up" size={16} color={colors.onMedia} /></Animated.View>}
    </Pressable>
  )
  return (
    <GestureDetector gesture={pan}>
      <View style={idle ? s.idle : s.row}>
        {!idle && (
          <Pressable onPress={() => void finish('stop')} disabled={writing} hitSlop={6}
            style={({ pressed }) => [s.round, s.plain, pressed && s.pressed]} accessibilityLabel="Stop recording">
            {writing ? <ActivityIndicator size="small" color={colors.composerIcon} /> : <Icon name="stop.fill" size={13} color={colors.composerIcon} />}
          </Pressable>
        )}
        {!idle && (writing ? <Text style={s.transcribing}>Transcribing…</Text> : (
          <>
            <Animated.View style={slide}>
              <Pressable onPress={() => void finish('cancel')} hitSlop={6} style={s.cancelWrap} accessibilityLabel="Cancel recording">
                <Icon name="chevron.left" size={11} color={colors.text2} />
                <Text style={s.cancel}>Swipe left to cancel</Text>
              </Pressable>
            </Animated.View>
            <View style={s.wave} pointerEvents="none">
              {Array.from({ length: BARS }, (_, i) => <Bar key={i} i={i} level={level} />)}
            </View>
            <Text style={s.time}>{clock(state.durationMillis)}</Text>
          </>
        ))}
        {main}
      </View>
    </GestureDetector>
  )
}

/** How far left a swipe goes before letting go cancels the recording. */
const CANCEL_AT = 58

const useStyles = themedStyles(colors => StyleSheet.create({
  round: { width: sizes.inner, height: sizes.inner, borderRadius: sizes.inner / 2, alignItems: 'center', justifyContent: 'center' },
  plain: { backgroundColor: colors.subtle },
  gap: { marginLeft: 8 },
  pressed: { transform: [{ scale: 0.94 }] },
  row: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9 },
  idle: { flexDirection: 'row' },
  cancelWrap: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  cancel: { color: colors.text2, fontSize: 13, flex: 0 },
  transcribing: { flex: 1, textAlign: 'center', color: colors.text2, fontSize: 13 },
  wave: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 3, height: 28, overflow: 'hidden' },
  bar: { flex: 1, minWidth: 2, height: 26, borderRadius: 3, backgroundColor: colors.text3 },
  time: { color: colors.text2, fontSize: 11, fontVariant: ['tabular-nums'] },
}))
